//! Gujarati ka with a subjoined ra. The diagonal inside the lower bowl
//! can disappear on binarization. Use the original grayscale samples.
use super::Hypothesis;
use image::GrayImage;

pub(super) fn revise(text: &mut String, main: &[Hypothesis], aux: &[Hypothesis], img: &GrayImage) {
    if main.len() != 6 || aux.len() != 8 || text.matches('ક').count() != 1 {
        return;
    }
    let Some((before, after)) = text.split_once("ક્") else {
        return;
    };
    if before.ends_with('્')
        || !matches!(after.chars().next(), Some('ક'..='હ'))
        || after.starts_with('ર')
    {
        return;
    }
    // Both models must agree on every other character. The fast model
    // omits the conjunct entirely, while the full reader must recover it
    // on all three original views and at least two additional views.
    let full = format!("{before}ક્ર{after}");
    let plain = format!("{before}ક{after}");
    if main[..3].iter().any(|(s, c)| s != &full || *c < 85)
        || main[3..].iter().any(|(s, c)| s != &plain || *c < 85)
        || aux[..4]
            .iter()
            .filter(|(s, c)| s == &full && *c >= 85)
            .count()
            < 2
        || aux[4..]
            .iter()
            .filter(|(s, c)| s == &plain && *c >= 80)
            .count()
            < 2
    {
        return;
    }
    if confirmed(img) {
        *text = full;
    }
}

fn confirmed(img: &GrayImage) -> bool {
    let (width, height) = (img.width() as usize, img.height() as usize);
    if width == 0 || height < 36 || width > 4120 || height > 4120 {
        return false;
    }
    let mut cols = vec![(height, 0); width];
    for (y, row) in img.as_raw().chunks_exact(width).take(height).enumerate() {
        for (&pixel, (t, b)) in row.iter().zip(&mut cols) {
            if pixel < 128 {
                *t = (*t).min(y);
                *b = y + 1;
            }
        }
    }
    let mut left = 0;
    let mut found = false;
    for span in cols.split(|&(_, b)| b == 0) {
        let w = span.len();
        let x = left;
        left += w + 1;
        if w < 22 {
            continue;
        }
        let top = span.iter().map(|p| p.0).min().unwrap();
        let h = span.iter().map(|p| p.1).max().unwrap() - top;
        if h < 36 || !(0.50..0.85).contains(&(w as f32 / h as f32)) {
            continue;
        }
        let matches = [105, 155].into_iter().all(|level| {
            let ink = |y: usize, a: usize, b: usize| {
                let i = (top + y * h / 100) * width + x;
                img.as_raw()[i + a * w / 100..i + b * w / 100]
                    .iter()
                    .filter(|&&v| v < level)
                    .count()
            };
            // Upper left arc and waist, then two separated strokes. The
            // inner stroke ends above the bowl, the outer continues.
            ink(25, 10, 47) >= 2
                && ink(25, 52, 100) == 0
                && ink(50, 15, 85) * 100 > 32 * w
                && ink(67, 45, 68) >= 2
                && ink(72, 34, 58) >= 2
                && ink(72, 67, 78) == 0
                && ink(72, 80, 100) >= 2
                && ink(81, 20, 69) == 0
                && ink(81, 78, 100) >= 2
                && ink(95, 10, 90) * 100 > 32 * w
        });
        if matches {
            if found {
                return false;
            }
            found = true;
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Luma;

    fn sample() -> GrayImage {
        GrayImage::from_fn(40, 60, |x, y| {
            let ink = y == 30
                || (y <= 30 && (8..14).contains(&x))
                || (y >= 30 && (32..37).contains(&x))
                || ((36..46).contains(&y) && (58..65).contains(&(x + y)))
                || (y >= 56 && (4..34).contains(&x));
            Luma([if ink { 0 } else { 255 }])
        })
    }

    #[test]
    fn inner_diagonal_must_be_present_at_both_thresholds() {
        let mut img = sample();
        assert!(confirmed(&img));
        for y in 36..46 {
            for x in 10..29 {
                img.put_pixel(x, y, Luma([120]));
            }
        }
        assert!(!confirmed(&img));
        assert!(!confirmed(&GrayImage::new(0, 0)));
        assert!(!confirmed(&GrayImage::new(40, 60)));
    }

    #[test]
    fn visual_match_cannot_override_disagreeing_readers() {
        let img = sample();
        let full = ("ક્રન".to_owned(), 93);
        let plain = ("કન".to_owned(), 92);
        let mut primary = [vec![full.clone(); 3], vec![plain.clone(); 3]].concat();
        let aux = [vec![full.clone(); 4], vec![plain; 4]].concat();
        let mut text = "ક્ન".to_owned();
        revise(&mut text, &primary, &aux, &img);
        assert_eq!(text, full.0);
        primary[1].0.push('!');
        text = "ક્ન".to_owned();
        revise(&mut text, &primary, &aux, &img);
        assert_eq!(text, "ક્ન");
    }
}
