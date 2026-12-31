//! Bengali chandrabindu written inside the arch of a preceding short i.
//! The two strokes merge at common sizes, so readers can drop the nasal sign.
//! The bowl remains visible as a second stroke between arch and headline.
use super::optical::{Glyph, project_ink};
use image::RgbImage;

const SHORT_I: char = 'ি';
const NASAL: char = 'ঁ';
// Letters with a full headline and nothing above it. Open-headed letters
// (kha, ga, nna, tha, dha, pa, sha) and tta/ttha have their own strokes there.
const CLOSED: &str = "কঘচছজঝডঢতদনফবভমযরলষসহড়ঢ়য়";

/// Byte offset after the first vowel sign, when the nasal sign can follow it.
fn slot(word: &str) -> Option<usize> {
    let mut chars = word.char_indices().peekable();
    let (_, letter) = chars.next()?;
    if !CLOSED.contains(letter) {
        return None;
    }
    chars.next_if(|&(_, c)| c == '\u{09BC}');
    let (at, sign) = chars.next()?;
    (sign == SHORT_I && chars.next().is_none_or(|(_, c)| c != NASAL))
        .then_some(at + SHORT_I.len_utf8())
}

fn has_bowl(glyph: Glyph, ink: &[u8], width: usize) -> bool {
    let (left, right) = (glyph.x as usize, glyph.end as usize);
    let (top, bottom) = (glyph.y as usize, glyph.bottom as usize);
    let set = |x: usize, y: usize| ink[y * width + x] > 120;
    let sums: Vec<_> = (top..bottom)
        .map(|y| (left..right).filter(|&x| set(x, y)).count())
        .collect();
    let peak = sums.iter().max().copied().unwrap_or_default();
    // The headline is the first row spanning almost the complete word.
    let Some(rise) = sums.iter().position(|&n| n * 5 >= peak * 4) else {
        return false;
    };
    if rise < 6 || rise * 2 > bottom - top {
        return false;
    }
    let double = (left..right.min(left + rise * 3))
        .filter(|&x| {
            let mut previous = false;
            let mut strokes = 0;
            for y in top..top + rise {
                let current = set(x, y);
                strokes += usize::from(current && !previous);
                previous = current;
            }
            // A slightly tilted headline crosses this boundary. A stroke that
            // continues below it belongs to the headline, not to the bowl.
            strokes - usize::from(previous) >= 2
        })
        .count();
    double * 5 > rise
}

pub(super) fn revise(crop: &RgbImage, text: &mut String) {
    let words: Vec<_> = text
        .split_whitespace()
        .map(|w| (w.as_ptr() as usize - text.as_ptr() as usize, slot(w)))
        .collect();
    if words.iter().all(|w| w.1.is_none())
        || crop.width() < 4
        || crop.height() < 4
        || crop.as_raw().len() > 12_000_000
    {
        return;
    }
    let (glyphs, ink) = project_ink(crop);
    // The first word is always anchored. Later words need an exact match
    // between text and ink, because broken headlines can split a word.
    let count = if glyphs.len() == words.len() {
        words.len()
    } else {
        glyphs.len().min(1)
    };
    let inserts: Vec<_> = words[..count]
        .iter()
        .zip(&glyphs)
        .filter_map(|(&(start, at), &glyph)| {
            let at = at?;
            has_bowl(glyph, &ink, crop.width() as usize).then_some(start + at)
        })
        .collect();
    for at in inserts.into_iter().rev() {
        text.insert(at, NASAL);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    // A headline, two stems, an arch and optionally the bowl under it.
    fn word(bowls: &[bool]) -> RgbImage {
        let mut image = RgbImage::from_pixel(100 * bowls.len() as u32, 80, Rgb([250; 3]));
        for (i, &bowl) in bowls.iter().enumerate() {
            let left = 10 + 100 * i as u32;
            let mut fill = |x: u32, y: u32, w: u32, h: u32| {
                for y in y..y + h {
                    for x in x..x + w {
                        image.put_pixel(left + x, y, Rgb([20; 3]));
                    }
                }
            };
            fill(0, 30, 70, 4);
            fill(6, 10, 4, 60);
            fill(40, 30, 4, 40);
            fill(6, 10, 34, 4);
            if bowl {
                fill(20, 20, 16, 4);
            }
        }
        image
    }

    #[test]
    fn a_bowl_inside_the_arch_restores_the_nasal_sign() {
        for (source, expected) in [("চিড়া", "চিঁড়া"), ("হিকা", "হিঁকা")]
        {
            let mut text = source.to_owned();
            revise(&word(&[true]), &mut text);
            assert_eq!(text, expected);
            let mut text = source.to_owned();
            revise(&word(&[false]), &mut text);
            assert_eq!(text, source);
        }
    }

    #[test]
    fn existing_signs_and_open_letters_are_kept() {
        for source in ["চিঁড়া", "ধিক", "গিঁট", "টিকা", "চাঁদ", "৪৫", ""]
        {
            let mut text = source.to_owned();
            revise(&word(&[true]), &mut text);
            assert_eq!(text, source);
        }
    }

    #[test]
    fn a_tilted_headline_is_not_a_bowl() {
        for slope in [-16i32, 16] {
            let source = word(&[false]);
            let mut tilted = RgbImage::from_pixel(100, 80, Rgb([250; 3]));
            for (x, y, pixel) in source.enumerate_pixels() {
                let y = y as i32 + (x as i32 - 50) / slope;
                if (0..80).contains(&y) {
                    tilted.put_pixel(x, y as u32, *pixel);
                }
            }
            let mut text = "বিকেলে".to_owned();
            revise(&tilted, &mut text);
            assert_eq!(text, "বিকেলে");
        }
    }

    #[test]
    fn later_words_need_matching_ink() {
        let mut text = "চিনি চিড়া".to_owned();
        revise(&word(&[false, true]), &mut text);
        assert_eq!(text, "চিনি চিঁড়া");
        let mut text = "চিনি ও চিড়া".to_owned();
        revise(&word(&[false, true]), &mut text);
        assert_eq!(text, "চিনি ও চিড়া");
    }
}
