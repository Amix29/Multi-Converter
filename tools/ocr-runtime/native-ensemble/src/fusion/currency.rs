//! Resolve isolated price cells using repeated geometric evidence.
//! Require an intact, separately visible symbol and the right number of
//! remaining glyphs. This avoids applying a currency correction to prose.
use super::{
    Line, Reading,
    optical::{Glyph, project_ink},
    shapes::components,
};
use regex::Regex;
use std::sync::LazyLock;

static PRICE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([^\d\s]?)( ?)(\d+(?:[.,]\d+)*)( ?)([^\d\s]?)$").unwrap());

fn runs(len: usize, mut has: impl FnMut(usize) -> bool) -> Vec<(usize, usize)> {
    let mut result = Vec::new();
    let mut start = None;
    for i in 0..=len {
        if i < len && has(i) {
            start.get_or_insert(i);
        } else if let Some(first) = start.take() {
            result.push((first, i))
        }
    }
    result
}

fn identify(g: Glyph, pixels: &[u8], width: usize, ruble: bool) -> Option<char> {
    let w = g.width() as usize;
    let h = g.height() as usize;
    let ratio = w as f32 / h as f32;
    if !(14..=384).contains(&h) || w < 6 || !(0.34..=1.22).contains(&ratio) {
        return None;
    }
    let has = |x: usize, y: usize| pixels[(g.y as usize + y) * width + g.x as usize + x] > 120;
    let (a, b) = (w as f32, h as f32);
    let horiz: Vec<_> = (0..h)
        .map(|y| (0..w).filter(|&x| has(x, y)).count() as f32 / a)
        .collect();
    let vert: Vec<_> = (0..w)
        .map(|x| (0..h).filter(|&y| has(x, y)).count() as f32 / b)
        .collect();
    let stem = vert
        .iter()
        .enumerate()
        .rev()
        .max_by(|a, b| a.1.total_cmp(b.1))?
        .0;
    let x = stem as f32 / a;
    let enclosed = || {
        let inverse: Vec<u8> = (0..h * w)
            .map(|i| if has(i % w, i / w) { 0 } else { 255 })
            .collect();
        components(&inverse, w, 128)
            .iter()
            .filter(|s| {
                s.rect.x > 0 && s.rect.y > 0 && s.rect.end < w as i32 && s.rect.bottom < h as i32
            })
            .count()
    };
    if ruble {
        if h < 15
            || !(0.42..0.98).contains(&ratio)
            || !(0.02..0.43).contains(&x)
            || vert[stem] <= 0.83
            || enclosed() != 1
        {
            return None;
        }
        let bars = runs(h, |y| horiz[y] > 0.55);
        let early = bars.iter().any(|&(first, last)| {
            (0.36..0.61).contains(&(first as f32 / b))
                && (first..last).any(|y| (0..stem).any(|x| has(x, y)))
        });
        let late = bars.iter().any(|&(first, last)| {
            (0.61..0.84).contains(&(first as f32 / b))
                && (last as f32) < 0.91 * b
                && (first..last).any(|y| (0..(stem / 2).max(1)).any(|x| has(x, y)))
        });
        return (early && late && horiz[h * 86 / 100..].iter().all(|&v| v < 0.48)).then_some('₽');
    }
    let bars: Vec<_> = runs(h, |y| horiz[y] > 0.78)
        .into_iter()
        .map(|(i, _)| i as f32 / b)
        .collect();
    if bars.len() >= 2
        && bars[0] < 0.09
        && (0.13..0.37).contains(&bars[1])
        && ratio < 0.91
        && vert[stem] < 0.85
        && horiz[h / 10..h * 38 / 100].iter().any(|&v| v < 0.55)
        && horiz[h * 62 / 100..].iter().all(|&v| v > 0.)
    {
        let middle =
            |y: usize| (0..w).filter(|&x| has(x, y)).sum::<usize>() as f32 / (horiz[y] * a * a);
        let from = middle(h * 62 / 100);
        let to = middle(h - 1);
        if to - from > 0.25 && from < 0.45 && to > 0.61 {
            return Some('₹');
        }
    }
    if bars.len() == 2 && (0.19..0.48).contains(&bars[0]) && (0.45..0.70).contains(&bars[1]) {
        let stems = runs(w, |x| vert[x] > 0.84);
        if stems.len() == 2
            && ((stems[0].0 + stems[0].1) as f32) < 0.76 * a
            && (stems[1].0 + stems[1].1) as f32 > 1.24 * a
            && runs(w, |x| (0..h / 8).any(|y| has(x, y))).len() == 2
            && enclosed() >= 2
            && (h * 4 / 10..h * 6 / 10).any(|y| (w * 43 / 100..=w * 57 / 100).any(|x| has(x, y)))
        {
            return Some('₦');
        }
    }
    if (0.13..0.51).contains(&x) && vert[stem] > 0.88 && (0.44..1.05).contains(&ratio) {
        let arms: Vec<_> = runs(h, |y| (0..(stem / 2).max(1)).any(|x| has(x, y)))
            .into_iter()
            .map(|(u, v)| (u + v) as f32 / (2. * b))
            .collect();
        let right = |y| (w * 8 / 10..w).any(|x| has(x, y));
        if arms.len() == 2
            && (0.12..0.48).contains(&arms[0])
            && (0.38..0.78).contains(&arms[1])
            && runs(w, |x| has(x, h * 3 / 4)).len() == 2
            && !(0..h * 13 / 100).any(right)
            && (h * 55 / 100..h * 9 / 10).any(right)
            && (h - h / 6..h).any(|y| (w * 4 / 10..w * 66 / 100).any(|x| has(x, y)))
            && (h * 12 / 100..h * 3 / 10).any(|y| (w * 57 / 100..w).any(|x| has(x, y)))
            && enclosed() == 0
        {
            return Some('₺');
        }
    }
    if let [(_, top), (bottom, end)] = runs(h, |y| horiz[y] > 0.).as_slice()
        && *bottom as f32 > 0.75 * b
        && *top as f32 > 0.65 * b
        && ((*end - *bottom) as f32) < 0.2 * b
        && horiz[*bottom..*end].iter().any(|&v| v > 0.56)
        && enclosed() >= 1
        && (w * 56 / 100..w)
            .any(|x| (0..*top).filter(|&y| has(x, y)).count() as f32 > 0.78 * (*top as f32))
        && horiz[top / 4..*top].iter().all(|&v| v > 0.06)
    {
        return Some('₫');
    }
    None
}

// A symbol and the adjacent digit can share the same column projection
// even though their ink is not connected. Only split a wide span if two
// independent, full-height shapes cover it and do not overlap horizontally.
fn split_edge(glyphs: &mut Vec<Glyph>, i: usize, pixels: &[u8], width: usize) {
    let Some(&span) = glyphs.get(i) else { return };
    if span.width() * 5 <= span.height() * 6 {
        return;
    }
    let mut bodies = components(pixels, width, 121)
        .into_iter()
        .map(|s| s.rect)
        .filter(|r| r.x >= span.x && r.end <= span.end && r.height() * 5 > 3 * span.height());
    let (Some(a), Some(b), None) = (bodies.next(), bodies.next(), bodies.next()) else {
        return;
    };
    let (left, right) = if a.x < b.x { (a, b) } else { (b, a) };
    if left.x == span.x && right.end == span.end && left.end == right.x {
        glyphs[i] = left;
        glyphs.insert(i + 1, right);
    }
}

fn proposal(line: &Line, text: &str) -> Option<(char, String)> {
    if text.len() > 80 || line.crop.as_raw().len() > 1_500_000 {
        return None;
    }
    let parts = PRICE.captures(text)?;
    let (left, amount, right) = (&parts[1], &parts[3], &parts[5]);
    if !left.is_empty() && !right.is_empty() {
        return None;
    }
    let (mut glyphs, pixels) = project_ink(&line.crop);
    if glyphs.len() == amount.chars().count() && (!left.is_empty() || !right.is_empty()) {
        let edge = if left.is_empty() {
            glyphs.len().checked_sub(1)?
        } else {
            0
        };
        split_edge(&mut glyphs, edge, &pixels, line.crop.width() as usize);
    }
    let n = glyphs.len().checked_sub(1)?;
    if n == 0 {
        return None;
    }
    let bare = left.is_empty() && right.is_empty();
    for suffix in [false, true] {
        if suffix && !left.is_empty() || !suffix && !right.is_empty() {
            continue;
        }
        let ruble = suffix && matches!(right, "Р" | "P");
        let g = glyphs[if suffix { n } else { 0 }];
        let Some(symbol) = identify(g, &pixels, line.crop.width() as usize, ruble) else {
            continue;
        };
        if suffix != matches!(symbol, '₫' | '₽')
            || left.starts_with(['€', '$', '¥', '₹', '₦', '₺']) && !left.starts_with(symbol)
        {
            continue;
        }
        let mut digits = amount.chars();
        if bare && n + 1 == digits.clone().count() {
            if suffix {
                digits.next_back();
            } else {
                digits.next();
            }
        }
        let digits = digits.as_str();
        if digits.chars().count() != n
            || !digits.starts_with(char::is_numeric)
            || !digits.ends_with(char::is_numeric)
        {
            continue;
        }
        let gap = if bare {
            let i = if suffix { n - 1 } else { 0 };
            if (glyphs[i + 1].x - glyphs[i].end) as f32 > 0.4 * g.height() as f32 {
                " "
            } else {
                ""
            }
        } else if suffix {
            &parts[4]
        } else {
            &parts[2]
        };
        return Some((
            symbol,
            if suffix {
                format!("{digits}{gap}{symbol}")
            } else {
                format!("{symbol}{gap}{digits}")
            },
        ));
    }
    None
}

pub(super) fn restore(lines: &[Line], readings: &mut [Reading]) {
    let mut hits = vec![];
    for (i, (line, r)) in lines.iter().zip(readings.iter()).enumerate() {
        if r.text.chars().any(char::is_numeric)
            && let Some((symbol, s)) = proposal(line, &r.text)
        {
            hits.push((i, symbol, s))
        }
    }
    for (i, symbol, s) in &hits {
        if *symbol == '₽' || hits.iter().any(|(j, c, _)| i != j && c == symbol) {
            readings[*i].text = s.clone();
        }
    }
}

#[test]
fn adjacent_ink_columns_need_disconnected_bodies() {
    let image = image::RgbImage::from_fn(34, 24, |x, y| {
        let stem = (2..22).contains(&y) && ((2..8).contains(&x) || (24..30).contains(&x));
        let arm = ((8..17).contains(&x) && y == 5) || ((17..24).contains(&x) && y == 18);
        image::Rgb([if stem || arm { 0 } else { 255 }; 3])
    });
    let (mut spans, mut pixels) = project_ink(&image);
    assert_eq!(spans.len(), 1);
    let mut joined = spans.clone();
    split_edge(&mut spans, 0, &pixels, 34);
    assert_eq!(spans.len(), 2);
    assert_eq!(spans[0].end, spans[1].x);
    for x in 8..24 {
        pixels[5 * 34 + x] = 255;
    }
    split_edge(&mut joined, 0, &pixels, 34);
    assert_eq!(joined.len(), 1);
}
