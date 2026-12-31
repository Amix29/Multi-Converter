//! Resolve detached accents in Latin text. Recognition must already have
//! found underdots on this page. Only change a letter with matching geometry
//! at several binarization thresholds, and abstain if they disagree.
use super::{
    Script, compact_script, is_combining_mark,
    optical::Glyph,
    shapes::{Shape, components},
};
use unicode_normalization::UnicodeNormalization;

const DOT: char = '\u{0323}';

fn clusters(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for c in text.nfd() {
        if is_combining_mark(c)
            && let Some(last) = out.last_mut()
        {
            last.push(c)
        } else {
            out.push(c.to_string())
        }
    }
    out
}

fn below(b: Glyph, m: &[Shape]) -> bool {
    let h = b.height() as f32;
    let w = b.width() as f32;
    m.iter()
        .filter(|s| {
            let r = s.rect;
            let x = (r.center() - b.x as f32) / w;
            let y = (r.y - b.y) as f32 / h;
            (0.22..0.78).contains(&x)
                && (0.95..1.35).contains(&y)
                && (0.5..=1.9).contains(&(r.width() as f32 / r.height() as f32))
                && (r.width() as f32) < 0.43 * h
                && (r.height() as f32) < 0.35 * h
        })
        .take(2)
        .count()
        == 1
}

fn above(b: Glyph, m: &[Shape]) -> Option<char> {
    let h = b.height() as f32;
    let mut marks = m.iter().filter(|s| {
        let r = s.rect;
        let x = (r.center() - b.x as f32) / b.width() as f32;
        (0.14..0.88).contains(&x)
            && (r.y - b.y) as f32 > -0.8 * h
            && (r.bottom - b.y) as f32 <= 0.04 * h
    });
    let best = marks.next()?;
    let r = best.rect;
    if marks.next().is_some()
        || r.width() < 3
        || r.height() < 3
        || r.width() as f32 >= 0.57 * h
        || r.height() as f32 >= 0.52 * h
        || best.slope.abs() < 0.38
    {
        return None;
    }
    Some(if best.slope < 0. {
        '\u{0301}'
    } else {
        '\u{0300}'
    })
}

fn corrected(t: &str, b: Glyph, m: &[Shape]) -> Option<String> {
    let first = t.chars().next()?;
    if !"eoEO".contains(first)
        || b.height() < 12
        || !(0.35..1.5).contains(&(b.width() as f32 / b.height() as f32))
    {
        return None;
    }
    let tone = above(b, m)?;
    let dotted = t.contains(DOT);
    if dotted && t.chars().skip(1).all(|c| matches!(c, DOT | '\u{0302}'))
        || !dotted && t.chars().skip(1).eq([tone]) && below(b, m)
    {
        Some(format!("{first}{DOT}{tone}"))
    } else if first.is_uppercase() && t.len() == 1 && !below(b, m) {
        Some(format!("{first}{tone}"))
    } else {
        None
    }
}

pub(super) fn revise(text: &mut String, pixels: &[u8], width: usize) {
    if width == 0
        || pixels.len() > 500_000
        || text.len() > 2048
        || !text.nfd().any(|c| "eoEO".contains(c))
        || text
            .chars()
            .any(|c| c.is_alphabetic() && compact_script(c) != Script::Latin)
    {
        return;
    }
    let mut letters = clusters(text);
    let seq: Vec<_> = letters
        .iter()
        .enumerate()
        .filter(|(_, s)| s.starts_with(char::is_alphanumeric) || s.starts_with(['?', '!', '#']))
        .map(|(i, _)| i)
        .collect();
    let dotted: Vec<_> = seq
        .iter()
        .copied()
        .filter(|&i| letters[i].contains(DOT))
        .collect();
    let mut votes: Vec<(Option<String>, u8, bool)> = vec![(None, 0, false); letters.len()];
    let h = (pixels.len() / width) as f32;
    for n in 14..=26 {
        let mut bodies = vec![];
        let mut marks = vec![];
        for s in components(pixels, width, ((n * 255 + 39) / 40) as u8) {
            let r = s.rect;
            if r.height() as f32 >= 0.255 * h {
                bodies.push(r)
            } else if s.area as f32 >= (0.001 * h * h).max(2.)
                && (r.width() as f32) < 0.28 * h
                && (r.height() as f32) < 0.22 * h
            {
                marks.push(s);
            }
        }
        if bodies.is_empty() || marks.is_empty() {
            continue;
        }
        bodies.sort_unstable_by_key(|r| r.x);
        let mut aligned = vec![None; letters.len()];
        if bodies.len() == seq.len() {
            for (&i, &b) in seq.iter().zip(&bodies) {
                aligned[i] = Some(b)
            }
        }
        if !dotted.is_empty() {
            let anchors: Vec<_> = bodies
                .iter()
                .copied()
                .filter(|&r| below(r, &marks))
                .collect();
            if anchors.len() == dotted.len() {
                for (&i, b) in dotted.iter().zip(anchors) {
                    if ((i as f32 + 0.5) / letters.len() as f32 - b.center() / width as f32).abs()
                        < 0.13
                    {
                        aligned[i] = Some(b)
                    }
                }
            }
        }
        for (i, b) in aligned.into_iter().enumerate() {
            if let Some(b) = b
                && let Some(s) = corrected(&letters[i], b, &marks)
            {
                let (candidate, n, conflict) = &mut votes[i];
                *conflict |= candidate.as_ref().is_some_and(|c| *c != s);
                *candidate = Some(s);
                *n += 1
            }
        }
    }
    for (letter, (candidate, n, conflict)) in letters.iter_mut().zip(votes) {
        if let Some(s) = candidate
            && n >= 3
            && !conflict
        {
            *letter = s
        }
    }
    *text = letters.concat().nfc().collect();
}

#[test]
fn accents_are_attached_to_the_matching_dotted_letter() {
    let mut pixels = vec![0; 30 * 40];
    for y in 12..30 {
        for x in 7..23 {
            pixels[y * 30 + x] = 255
        }
    }
    for y in 4..10 {
        for x in 0..3 {
            pixels[y * 30 + 18 - y + x] = 255
        }
    }
    for y in 32..36 {
        for x in 13..17 {
            pixels[y * 30 + x] = 255
        }
    }
    let mut letter = "ẹ".to_string();
    revise(&mut letter, &pixels, 30);
    assert_eq!(letter, "ẹ\u{0301}");
    let mut plain = "e".to_string();
    revise(&mut plain, &pixels, 30);
    assert_eq!(plain, "e");
}

/// A diagonal acute and a dot over a capital can share a small bounding
/// rectangle. Verify the detached accent oriention before resolving Z.
pub(super) fn capital(text: &mut String, alt: &str, pixels: &[u8], width: usize) {
    if !text.contains('Ż')
        || text.chars().any(char::is_lowercase)
        || text.chars().count() != alt.chars().count()
    {
        return;
    }
    let shapes = components(pixels, width, 121);
    let Some(left) = shapes.iter().map(|s| s.rect.x).min() else {
        return;
    };
    let Some(right) = shapes.iter().map(|s| s.rect.end).max() else {
        return;
    };
    let height = (pixels.len() / width) as f32;
    let weight = |c| match c {
        ' ' | 'I' | 'J' | 'İ' => 0.55,
        'W' | 'M' => 1.26,
        _ => 1.,
    };
    let scale = (right - left) as f32 / text.chars().map(weight).sum::<f32>();
    let tolerance = 0.46 * width as f32 / text.chars().count() as f32;
    let mut x = left as f32;
    *text = text
        .chars()
        .zip(alt.chars())
        .map(|(c, other)| {
            let advance = weight(c) * scale;
            let center = x + 0.5 * advance;
            x += advance;
            if c != 'Ż' || other != 'Z' {
                return c;
            }
            let mut options = shapes.iter().filter(|s| {
                let r = s.rect;
                (r.center() - center).abs() < tolerance
                    && (r.y as f32) < 0.27 * height
                    && (0.06..0.30).contains(&(r.height() as f32 / height))
                    && (0.64..1.90).contains(&(r.width() as f32 / r.height() as f32))
            });
            if options
                .next()
                .is_some_and(|s| s.slope < -0.56 && s.rect.height() >= 4)
                && options.next().is_none()
            {
                'Ź'
            } else {
                c
            }
        })
        .collect();
}
