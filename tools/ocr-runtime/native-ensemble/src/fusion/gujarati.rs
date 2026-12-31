//! Differentiate Gujarati ધ from the conjunct દ્ય by the extra ascending
//! hook. No word lists or font templates are needed. Restrict changes to
//! isolated, unambiguous spans, with matching profiles at two thresholds.
use super::{
    optical::{Glyph, project_ink},
    shapes::components,
};

fn hooked(stem: Glyph, ink: &[u8], width: usize) -> bool {
    let (h, w) = (stem.height(), stem.width());
    if h < 24 || w < 18 || !(0.52..0.94).contains(&(w as f32 / h as f32)) {
        return false;
    }
    [100, 150].into_iter().all(|level| {
        let has =
            |x: i32, y: i32| ink[(stem.y + y) as usize * width + (stem.x + x) as usize] > level;
        // The tall upright on the right starts distinctly below the hook.
        // On plain dha it begins at nearly the same height as the bowl.
        let col = (w * 6 / 10..w * 9 / 10)
            .max_by_key(|&x| (0..h).filter(|&y| has(x, y)).count())
            .unwrap();
        let Some(top) = (0..h).find(|&y| has(col, y)) else {
            return false;
        };
        if !(0.11..0.27).contains(&(top as f32 / h as f32))
            || (top..h - h / 6).filter(|&y| has(col, y)).count() * 100 < 58 * h as usize
        {
            return false;
        }
        let center = |y: i32| {
            let mut n = 0;
            let mut sum = 0;
            // Only track the left stroke. A neighboring vowel or stem can
            // project into this column range after subpixel rectification.
            for x in 0..col - w / 8 {
                if has(x, y) {
                    sum += x;
                    n += 1
                } else if n > 0 {
                    break;
                }
            }
            (n >= 2).then_some(sum as f32 / n as f32 / w as f32)
        };
        let (Some(tip), Some(bend), Some(bowl)) = (
            center(1),
            center((top * 2 / 3).max(2)),
            center(h * 35 / 100),
        ) else {
            return false;
        };
        // The upper stroke curls to the right, then back into the left
        // bowl, with a second leftward curve below the central bar.
        bend > tip + 0.07
            && bend > bowl + 0.14
            && bend > 0.28
            && bowl < 0.26
            && (h * 40 / 100..h * 56 / 100)
                .any(|y| (0..col - w / 8).filter(|&x| has(x, y)).count() as f32 > 0.28 * w as f32)
            && (h * 65 / 100..h * 85 / 100)
                .any(|y| (0..col).filter(|&x| has(x, y)).count() as f32 > 0.40 * w as f32)
    })
}

pub(super) fn revise(image: &image::RgbImage, text: &mut String) {
    if !text.contains('ધ') || text.contains("  ") || image.as_raw().len() > 1_500_000 {
        return;
    }
    let (g, pixels) = project_ink(image);
    let count = text.split(' ').count();
    if g.len() < count {
        return;
    }
    let width = image.width() as usize;
    let mut breaks: Vec<_> = g
        .windows(2)
        .enumerate()
        .map(|(i, p)| (p[1].x - p[0].end, i + 1))
        .collect();
    breaks.sort_unstable_by_key(|v| std::cmp::Reverse(v.0));
    breaks.truncate(count - 1);
    if breaks
        .iter()
        .any(|&(gap, _)| (gap as f32) < image.height() as f32 * 0.10)
    {
        return;
    }
    breaks.sort_unstable_by_key(|v| v.1);
    breaks.push((0, g.len()));
    let parts = components(&pixels, width, 101);
    let mut start = 0;
    let mut result = String::new();
    for (word, (_, end)) in text.split(' ').zip(breaks) {
        if start > 0 {
            result.push(' ')
        }
        let left = g[start].x;
        let w = g[end - 1].end - left;
        start = end;
        let Some((before, after)) = word
            .split_once('ધ')
            .filter(|(a, b)| !a.ends_with('્') && !b.starts_with('્') && !b.contains('ધ'))
        else {
            result.push_str(word);
            continue;
        };
        let measure = |s: &str| {
            s.chars()
                .map(|c| match c {
                    'ા' | 'િ' | 'ી' | 'ો' | 'ૌ' => 0.40,
                    'ે' | 'ૈ' | 'ુ' | 'ૂ' | 'ં' | '્' => 0.,
                    _ => 1.,
                })
                .sum::<f32>()
        };
        let expected = left as f32 + (measure(before) + 0.5) / measure(word) * w as f32;
        let mut options = parts.iter().filter(|s| {
            let r = s.rect;
            r.x >= left
                && r.end <= left + w
                && (r.center() - expected).abs() < 0.35 * r.width() as f32
                && r.height() as f32 > image.height() as f32 * 0.40
        });
        if let Some(s) = options.next()
            && options.next().is_none()
            && hooked(s.rect, &pixels, width)
        {
            result.push_str(before);
            result.push_str("દ્ય");
            result.push_str(after)
        } else {
            result.push_str(word)
        }
    }
    *text = result
}

#[test]
fn detached_ink_does_not_shift_the_hook_measurement() {
    let body = Glyph {
        x: 0,
        end: 30,
        y: 0,
        bottom: 40,
    };
    let mut ink = vec![0; 30 * 40];
    let mut fill = |rows: std::ops::Range<usize>, cols: std::ops::Range<usize>, v: u8| {
        for y in rows {
            for x in cols.clone() {
                ink[y * 30 + x] = v
            }
        }
    };
    fill(0..3, 2..9, 255);
    fill(3..8, 8..13, 255);
    fill(8..13, 5..10, 255);
    fill(13..18, 0..5, 255);
    fill(18..21, 3..15, 255);
    fill(21..29, 1..6, 255);
    fill(29..33, 4..26, 255);
    fill(7..40, 21..26, 255);
    fill(13..18, 16..18, 130);
    assert!(hooked(body, &ink, 30));
    for y in 0..7 {
        ink[y * 30 + 25] = 255;
    }
    assert!(!hooked(body, &ink, 30));
}
