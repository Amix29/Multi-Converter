use super::*;
use image::{Rgb, RgbImage};
use unicode_script::UnicodeScript;

#[test]
fn empty_and_unrelated_pages_need_no_libraries() -> Result<()> {
    let mut engine = Indic::load(Path::new("not-required"))?;
    engine.refine(&[], &mut [])?;
    let item = Line {
        crop: RgbImage::new(1, 1),
        points: [[0.; 2]; 4],
    };
    assert!(engine.refine(std::slice::from_ref(&item), &mut []).is_err());
    let mut row = BTreeMap::from([(
        "base".into(),
        Reading {
            text: "sample".into(),
            confidence: 1.,
        },
    )]);
    engine.refine(&[item], std::slice::from_mut(&mut row))?;
    assert!(engine.api.is_none());
    assert_eq!(row.len(), 1);
    Ok(())
}

#[test]
fn align_keeps_insertions_and_repeated_characters() {
    for a in ["", "ક્રમ", "தமிழ்", "aaaa", "A    B", "þé"] {
        for b in ["", "કો, ક્રમ", "aaaaaa", "A   B", "ગુજરાતી"] {
            let aligned = vote::align(
                &a.chars().collect::<Vec<_>>(),
                &b.chars().collect::<Vec<_>>(),
            );
            assert_eq!(aligned.concat(), b);
            assert_eq!(aligned.len(), 2 * a.chars().count() + 1);
        }
    }
}

#[test]
fn consensus_preserves_spaces_quotes_codes_and_currency() {
    let rows = vec![("સાચું  લખાણ".to_owned(), 95); 6];
    let extra = vec![("«સાચું  લખાણ»".to_owned(), 92); 3];
    let r = vote::choose("સાચું  લખાણ", &rows, &extra, &[], true, false).unwrap();
    assert_eq!(r.text, "«સાચું  લખાણ»");
    assert_eq!(r.confidence, 0.92);
    let primary = vec![("ਪੰਜਾਬ A".to_owned(), 85); 6];
    assert_eq!(
        vote::choose("ਪੰਜਾਬ API", &primary, &[], &[], false, false)
            .unwrap()
            .text,
        "ਪੰਜਾਬ API"
    );
    let digits = vec![("42".to_owned(), 91); 6];
    let symbol = vec![("₹42".to_owned(), 87); 2];
    assert_eq!(
        vote::choose("42", &digits, &[], &symbol, true, false)
            .unwrap()
            .text,
        "₹42"
    );
    assert!(vote::choose("42", &[], &[], &[], true, true).is_none());
    assert!(vote::choose(&"x".repeat(513), &digits, &[], &[], true, true).is_none());
}

#[test]
fn tiny_crops_and_inverse_backgrounds_keep_a_white_border() {
    for (w, h) in [(1, 1), (3, 1), (11, 12), (416, 49)] {
        let mut img = RgbImage::from_pixel(w, h, Rgb([0; 3]));
        img.put_pixel(w / 2, h / 2, Rgb([255; 3]));
        let views = Variants::new(&img);
        assert_eq!(views.raw.dimensions(), (w + 24, h + 24));
        assert_eq!(views.scaled.height(), 96);
        assert_eq!(views.binary.height(), 84);
        for view in [
            &views.raw,
            &views.scaled,
            &views.trimmed,
            &views.local,
            &views.binary,
        ] {
            assert!(view.rows().next().unwrap().all(|p| p[0] == 255));
        }
    }
}

#[test]
#[ignore = "requires pinned Tesseract and ONNX libraries, weights and synthetic Indic fixtures"]
fn real_scripts_and_repeated_pages() -> Result<()> {
    use crate::{detector, models, recognize};
    let root = PathBuf::from(std::env::var_os("MC_ENSEMBLE_ASSETS").expect("MC_ENSEMBLE_ASSETS"));
    let fixtures = PathBuf::from(std::env::var_os("MC_INDIC_FIXTURES").expect("MC_INDIC_FIXTURES"));
    models::initialize()?;
    let mut det = models::session(&root, "detector", 1)?;
    let mut world = models::Expert::load(&root, "world")?;
    let mut engine = Indic::load(&root)?;
    for (lang, key, script) in [("gu", "tess-guj", Gujarati), ("pa", "tess-pan", Gurmukhi)] {
        let image = image::open(fixtures.join(format!("world-{lang}-document.png")))?.into_rgb8();
        let lines = detector::detect(&image, &mut det)?;
        assert!(!lines.is_empty());
        let crops = lines.iter().map(|line| &line.crop).collect::<Vec<_>>();
        let reads = recognize::recognize_batch(&mut world.model, "world", &world.vocab, &crops)?;
        let rows = reads
            .into_iter()
            .map(|r| BTreeMap::from([("world".into(), r)]))
            .collect::<Vec<_>>();
        assert_eq!(fusion::page_script(&rows), script);
        let mut result = Vec::new();
        for _ in 0..2 {
            let now = std::time::Instant::now();
            let mut augmented = rows.clone();
            engine.refine(&lines, &mut augmented)?;
            let texts = augmented
                .iter()
                .filter_map(|row| row.get(key))
                .map(|r| {
                    assert!((0.0..=1.0).contains(&r.confidence));
                    r.text.clone()
                })
                .collect::<Vec<_>>();
            eprintln!("{lang}: {} lines, {:?}", texts.len(), now.elapsed());
            assert!(
                texts
                    .iter()
                    .any(|text| text.chars().any(|c| c.script() == script))
            );
            result.push(texts);
        }
        assert_eq!(result[0], result[1]);
    }
    Ok(())
}

#[test]
fn guarded_codes_allow_only_independently_confirmed_vowel_changes() {
    let source = "AZ-9 ਪੇ ਲੂ ਗਾ";
    let view = "॥-9 ਪੋ ਲੂ ਗਾ";
    let main = vec![(view.to_owned(), 92); 6];
    let mut extra = vec![(view.to_owned(), 89); 8];
    let vote = |s, p: &[Hypothesis], a: &[Hypothesis]| {
        vote::choose(s, p, a, &[], false, false).unwrap().text
    };
    assert_eq!(vote(source, &main, &extra), "AZ-9 ਪੋ ਲੂ ਗਾ");
    assert_eq!(vote("AZ-9 ਪੁ ਲੂ ਗਾ", &main, &extra), "AZ-9 ਪੋ ਲੂ ਗਾ");
    for s in [
        "AZ-9 ਗੇ ਲੂ ਗਾ",
        "AZ-9 ਪੇ ਲਾ ਗਾ",
        "AZ-9 ਪੇ! ਲੂ ਗਾ",
        "AZ-9  ਪੇ ਲੂ ਗਾ",
    ] {
        assert_eq!(vote(s, &main, &extra), s);
    }
    extra[0].0 = "॥-9 ਪੇ ਲੂ ਗਾ".into();
    assert_eq!(vote(source, &main, &extra), source);
    extra[0].0 = "॥-9 ਪੀ ਲੂ ਗਾ".into();
    assert_eq!(vote(source, &main, &extra), source);
    extra[..4].fill((view.to_owned(), 65));
    assert_eq!(vote(source, &main, &extra), source);
}
