use super::*;
fn single(key: &str, text: &str, confidence: f32) -> Row {
    Row::from([(
        key.to_owned(),
        Reading {
            text: text.into(),
            confidence,
        },
    )])
}

#[test]
fn rtl_preserves_codes_while_reversing_visual_order() {
    let rows = [
        single("pg", "AB-123 ابحرم", 0.99),
        single("pg", "14:58 םולש", 0.985),
    ];
    let result = fuse(&[], &rows);
    assert_eq!(result[0].text, "مرحبا AB-123");
    assert_eq!(result[1].text, "שלום 14:58");
    assert_eq!(rtl::ordered("(ABC) םולש", "rtl"), "שלום (ABC)");
}

#[test]
fn empty_and_partial_rows_stay_aligned() {
    let rows = [
        single("base", "Cafe\u{301}", 0.91),
        Row::new(),
        single("small", "日本語", 0.99),
    ];
    let output = fuse(&[], &rows);
    assert_eq!(output.len(), rows.len());
    assert_eq!(output[0].text, "Café");
    assert_eq!(output[1].text, "");
    assert_eq!(output[2].text, "日本語");
}

#[test]
fn complementary_evidence_keeps_inverted_marks_and_spaces() {
    let mut row = single("small", "Dos  puertas!", 0.94);
    row.extend(single("pg", "¡Dos puertas!", 0.98));
    assert_eq!(fuse(&[], &[row])[0].text, "¡Dos  puertas!");
}

fn strips(width: u32, runs: &[(u32, u32)], height: u32) -> Line {
    let crop = image::RgbImage::from_fn(width, height + 6, |x, y| {
        let ink = (3..height + 3).contains(&y) && runs.iter().any(|&(a, b)| (a..b).contains(&x));
        image::Rgb([if ink { 0 } else { 255 }; 3])
    });
    Line {
        crop,
        points: [[0.; 2]; 4],
    }
}

#[test]
fn grid_spacing_requires_consistent_pitch() {
    let lines = [
        strips(
            100,
            &[(5, 10), (15, 20), (25, 30), (55, 60), (65, 70), (75, 80)],
            17,
        ),
        strips(
            100,
            &[(5, 10), (15, 20), (25, 30), (55, 60), (72, 77), (78, 83)],
            17,
        ),
    ];
    let row = single("small", "Dog cat", 0.99);
    let out = fuse(&lines, &[row.clone(), row]);
    assert_eq!(out[0].text, "Dog  cat");
    assert_eq!(out[1].text, "Dog cat");
}

#[test]
fn neighboring_rtl_lines_can_confirm_spacing() {
    let row = single("pg", "درو رهب ءام", 0.99);
    let lines = [
        strips(125, &[(5, 28), (45, 68), (85, 108)], 20),
        strips(125, &[(5, 28), (36, 59), (67, 90)], 20),
    ];
    let alone = fuse(&lines, std::slice::from_ref(&row));
    let both = fuse(&lines, &[row.clone(), row]);
    assert_eq!(alone[0].text, "ماء بهر ورد");
    assert_eq!(both[0].text, "ماء  بهر  ورد");
    assert_eq!(both[1].text, "ماء بهر ورد");
}

#[test]
fn east_asian_advances_preserve_radicals() {
    let lines = [strips(
        170,
        &[
            (3, 9),
            (11, 21),
            (25, 43),
            (56, 74),
            (78, 96),
            (109, 127),
            (131, 149),
        ],
        20,
    )];
    let out = fuse(&lines, &[single("small", "朝日山川昼夜", 0.99)]);
    assert_eq!(out[0].text, "朝日 山川 昼夜");
}

#[test]
fn keep_persian_yeh_unless_arabic_is_unambiguous() {
    let mut arabic = [Reading {
        text: "موسى ويحيی.".into(),
        confidence: 1.,
    }];
    let mut persian = [Reading {
        text: "موسى ويحيی، پنج".into(),
        confidence: 1.,
    }];
    rtl::restore_finals(&mut arabic);
    rtl::restore_finals(&mut persian);
    assert_eq!(arabic[0].text, "موسى ويحيى.");
    assert_eq!(persian[0].text, "موسى ويحيی، پنج");
}

#[test]
fn keep_quoted_span_in_urdu_dialogue() {
    let row = single("pg", "‘؟ےہ تقو” ،وھکید", 0.99);
    assert_eq!(fuse(&[], &[row])[0].text, "دیکھو، ”وقت ہے؟“");
}

#[test]
fn use_corroboration_for_apostrophes_without_replacing_words() {
    let rows = [
        single("pg", "L'oiseau", 0.99),
        single("pg", "isn’t", 0.99),
        single("pg", "it’s", 0.99),
    ];
    let mut result = ["L’oiseau", "isn't", "its"].map(|s| Reading {
        text: s.into(),
        confidence: 0.99,
    });
    corroborate(&rows, &mut result);
    assert_eq!(result.map(|r| r.text), ["L'oiseau", "isn’t", "its"]);
}

#[test]
fn arabic_numeric_cells_use_the_local_decimal_separator() {
    let header = single("pg", "ةروتاف", 0.99);
    let mut amount = single("pg", "۴۲,۰۰", 0.87);
    amount.extend(single("waraqa", "٤٢٫٠٠", 0.99));
    let out = fuse(&[], &[header, amount]);
    assert_eq!(out[1].text, "٤٢٫٠٠")
}

#[test]
fn terminal_marks_need_two_supporting_readers() {
    let mut row = single("world", "“ગુજરાતી”", 0.97);
    row.extend(single("tess-guj", "“ગુજરાતી”", 0.98));
    row.extend(single("pg", "“!”", 0.94));
    let before = fuse(&[], std::slice::from_ref(&row));
    assert_eq!(before[0].text, "“ગુજરાતી”");
    row.extend(single("small", "!”", 0.85));
    assert_eq!(fuse(&[], &[row])[0].text, "“ગુજરાતી!”");
}

#[test]
fn keep_nukta_when_only_change_in_wider_reading() {
    let mut row = single("world", "कलम", 0.96);
    row.extend(single("pg", "कलम", 0.99));
    row.extend(single("pg-wide", "क़लम", 0.94));
    assert_eq!(fuse(&[], &[row])[0].text, "क़लम");
}

#[test]
fn nominal_pitch_does_not_split_wide_letters() {
    let line = strips(
        120,
        &[
            (3, 9),
            (15, 21),
            (27, 33),
            (51, 57),
            (75, 81),
            (87, 93),
            (111, 117),
        ],
        17,
    );
    let row = single("base", "film set", 0.99);
    assert_eq!(fuse(&[line], &[row])[0].text, "film set");
}

#[test]
fn high_confidence_minor_script_can_override_latin_noise() {
    let mut row = single("base", "A0 B2", 0.86);
    row.extend(single("world", "ቤተ መጻሕፍት", 0.77));
    row.extend(single("pg", "ቤተ መጻሕፍት", 0.999));
    assert_eq!(fuse(&[], &[row])[0].text, "ቤተ መጻሕፍት")
}
