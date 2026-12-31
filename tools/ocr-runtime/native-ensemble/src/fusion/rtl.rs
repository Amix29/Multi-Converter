use super::{
    Reading, Row, best, decode, is_combining_mark,
    scripts::{ArabicKind, Page},
};
use unicode_bidi::{
    BidiClass::{AL, AN, EN, ET, L, R},
    bidi_class,
};
use unicode_normalization::UnicodeNormalization;

fn strong(c: char) -> bool {
    matches!(bidi_class(c), R | AL) && c.is_alphabetic()
}

fn ltr(c: char) -> bool {
    matches!(bidi_class(c), L | EN | AN)
}

fn split(text: &str, cluster: bool) -> Vec<String> {
    let chars: Vec<_> = text.chars().collect();
    let mut parts = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let start = i;
        let c = chars[i];
        i += 1;
        if ltr(c) {
            let mut letters = c.is_alphabetic();
            while i < chars.len() {
                let mut j = i;
                while j < chars.len()
                    && (".,:/+−-_－–‑'’@#&·٫٬\\ ".contains(chars[j])
                        || chars[j].is_whitespace()
                        || is_combining_mark(chars[j]))
                {
                    j += 1
                }
                if j == chars.len()
                    || !ltr(chars[j])
                    || (!letters
                        && chars[j].is_numeric()
                        && chars[i..j].iter().any(|c| c.is_whitespace()))
                {
                    break;
                }
                letters |= chars[j].is_alphabetic();
                i = j + 1;
            }
        }
        if cluster && is_combining_mark(c) {
            while i < chars.len() && (strong(chars[i]) || is_combining_mark(chars[i])) {
                i += 1
            }
            parts.push(chars[start..i].iter().rev().collect());
        } else {
            if cluster && c.is_alphanumeric() {
                while i < chars.len() && is_combining_mark(chars[i]) {
                    i += 1
                }
            }
            parts.push(chars[start..i].iter().collect());
        }
    }
    parts
}

// Preserve Western currency signs adjacent to numbers, except after an
// Arabic strong letter (EN takes the Arabic-number direction there).
fn numeric_signs(tokens: &mut [String]) {
    let mut direction = R;
    for i in (0..tokens.len()).rev() {
        let Some(c) = tokens[i].chars().next() else {
            continue;
        };
        if strong(c) {
            direction = bidi_class(c);
            continue;
        }
        if !ltr(c) {
            continue;
        }
        if tokens[i].chars().any(|c| bidi_class(c) == L) {
            direction = L;
        }
        if direction == AL {
            continue;
        }
        let last = tokens[i].chars().next_back().unwrap_or(c);
        for (index, edge) in [(i.wrapping_sub(1), c), (i + 1, last)] {
            if index >= tokens.len() || bidi_class(edge) != EN {
                continue;
            }
            let mut chars = tokens[index].chars();
            if let Some(sign) = chars.next()
                && chars.next().is_none()
                && bidi_class(sign) == ET
            {
                if index < i {
                    tokens[i].insert(0, sign)
                } else {
                    tokens[i].push(sign)
                }
                tokens[index].clear();
            }
        }
    }
}

// Decode visual order exactly once. English lines must not be reversed,
// and visual LTR islands (email addresses, dates, prices) stay intact.
pub(super) fn ordered(text: &str, model: &str) -> String {
    let (mut rtl, mut left) = (0, 0);
    for c in text.chars() {
        match bidi_class(c) {
            R | AL => rtl += 1,
            L => left += 1,
            _ => {}
        }
    }
    if rtl == 0 || (model.starts_with("pg") && left > rtl) || !text.chars().any(strong) {
        return text.nfc().collect();
    }
    let mut tokens = split(text, model == "arabic");
    numeric_signs(&mut tokens);
    for (a, b) in "([{<«‹“‘".chars().zip(")]}>»›”’".chars()) {
        if !text.contains(a) || !text.contains(b) {
            continue;
        }
        let mut pending = Vec::new();
        let mut visual = None;
        for i in 0..tokens.len() {
            let mut chars = tokens[i].chars();
            let Some(ch) = chars.next() else { continue };
            if chars.next().is_some() {
                continue;
            }
            if ch == a && *visual.get_or_insert(true) {
                pending.push(i)
            }
            if ch == b
                && *visual.get_or_insert(false)
                && let Some(j) = pending.pop()
            {
                tokens.swap(i, j);
            }
        }
    }
    tokens.iter().rev().flat_map(|t| t.chars()).nfc().collect()
}

fn urdu_quotes(text: &str) -> String {
    static PAIR: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?m)(^|\s)([“”‘’]{1,2})([^“”‘’\n]+)([“”‘’]{1,2})").unwrap()
    });
    PAIR.replace_all(text, |caps: &regex::Captures<'_>| {
        let span = caps.get(0).unwrap();
        let rest = &text[span.end()..];
        if (rest.is_empty() || rest.starts_with(char::is_whitespace))
            && (caps[2].contains(['“', '”']) || caps[4].contains(['“', '”']))
            && caps[3].chars().any(strong)
        {
            format!("{}”{}“", &caps[1], &caps[3])
        } else {
            span.as_str().to_string()
        }
    })
    .into_owned()
}

pub(super) fn select(row: &Row, page: &Page) -> Reading {
    let mut main = best(row, &["pg", "rtl", "arabic", "waraqa"]);
    match page.arabic {
        ArabicKind::Persian => main.text = main.text.replace('ۀ', "هٔ"),
        ArabicKind::Urdu => {
            main.text = urdu_quotes(&main.text);
            if let Some(other) = row
                .get("waraqa")
                .filter(|r| r.confidence > 0.93 && r.text.chars().any(is_combining_mark))
            {
                let visual = ordered(&other.text, "waraqa");
                if main.text.matches(' ').count() == visual.matches(' ').count() {
                    main.text = main
                        .text
                        .split(' ')
                        .zip(visual.split(' '))
                        .map(|(a, b)| {
                            if b.len() > a.len()
                                && b.chars().filter(|c| !is_combining_mark(*c)).eq(a.chars())
                            {
                                b
                            } else {
                                a
                            }
                        })
                        .collect::<Vec<_>>()
                        .join(" ")
                }
            }
        }
        ArabicKind::Standard => {
            if let Some(r) = row.get("waraqa").filter(|r| !r.text.trim().is_empty()) {
                let second = decode("waraqa", r);
                if second.text.replace(' ', "") != main.text.replace(' ', "")
                    && (second.text.chars().any(strong)
                        || ((second.confidence >= 0.90
                            || main
                                .text
                                .chars()
                                .map(|c| match c {
                                    '۰'..='۹' => {
                                        char::from_u32(c as u32 - '۰' as u32 + '٠' as u32)
                                            .unwrap_or(c)
                                    }
                                    _ => c,
                                })
                                .eq(second.text.chars()))
                            && second.text.chars().any(|c| matches!(c, '٠'..='٩'))
                            && second
                                .text
                                .chars()
                                .all(|c| matches!(c, '٠'..='٩' | '٫' | '٬' | ' '))
                            && (!main.text.chars().any(char::is_alphabetic)
                                || row.get("arabic").is_some_and(|a| {
                                    a.text == second.text && a.confidence > 0.85
                                }))))
                    && second.confidence >= 0.65
                    && !(main.text.chars().any(is_combining_mark)
                        && !row.get("arabic").is_some_and(|a| {
                            ordered(&a.text, "arabic") == second.text && a.confidence > 0.9
                        })
                        && main
                            .text
                            .chars()
                            .filter(|c| !is_combining_mark(*c))
                            .eq(second.text.chars()))
                {
                    return second;
                }
            }
        }
    }
    main
}

pub(super) struct Spacing {
    h: f32,
    gaps: Vec<f32>,
}

pub(super) fn spacing(img: &image::RgbImage, item: &Reading, row: &Row) -> Option<Spacing> {
    let count = item.text.matches(' ').count();
    if !(2..=128).contains(&count)
        || item.text.contains("  ")
        || img.as_raw().len() > 12_000_000
        || !item
            .text
            .chars()
            .all(|c| matches!(c,'ء'..='ي'|'٠'..='٩'|'0'..='9'|' '))
    {
        return None;
    }
    let pg = row.get("pg")?;
    if pg.confidence < 0.95 || ordered(&pg.text, "pg") != item.text {
        return None;
    }
    let glyphs = super::optical::project(img);
    let h = (glyphs.iter().map(|g| g.bottom).max()? - glyphs.iter().map(|g| g.y).min()?) as f32;
    if h < 20. || glyphs.len() <= count {
        return None;
    }
    let mut gaps: Vec<_> = glyphs
        .windows(2)
        .enumerate()
        .map(|(i, g)| (i, (g[1].x - g[0].end) as f32))
        .collect();
    gaps.sort_unstable_by(|a, b| b.1.total_cmp(&a.1));
    if gaps[count - 1].1 < 0.28 * h
        || gaps
            .get(count)
            .is_some_and(|g| gaps[count - 1].1 < 1.65 * g.1)
    {
        return None;
    }
    gaps.truncate(count);
    gaps.sort_unstable_by_key(|a| std::cmp::Reverse(a.0));
    Some(Spacing {
        h,
        gaps: gaps.into_iter().map(|p| p.1).collect(),
    })
}

pub(super) fn restore_gaps(out: &mut [Reading], lines: &[(usize, Spacing)]) {
    // Evidence from two nearby independent word spaces is needed for
    // both widths. An isolated wide space can just be a non-joining letter.
    for (i, (idx, row)) in lines.iter().enumerate() {
        if !row.gaps.iter().any(|g| *g > 0.71 * row.h) {
            continue;
        }
        let (mut small, mut large) = (Vec::new(), Vec::new());
        for (j, other) in &lines[i.saturating_sub(1)..(i + 2).min(lines.len())] {
            if idx.abs_diff(*j) > 1 || !(0.78..=1.29).contains(&(other.h / row.h)) {
                continue;
            }
            for &g in &other.gaps {
                if g < 0.60 * row.h {
                    small.push(g)
                } else if g > 0.71 * row.h {
                    large.push(g)
                }
            }
        }
        let median = |v: &mut [f32]| -> Option<f32> {
            v.sort_unstable_by(f32::total_cmp);
            if v.len() < 2 || v.last()? > &(1.22 * v[0]) {
                return None;
            }
            Some((v[v.len() / 2] + v[(v.len() - 1) / 2]) * 0.5)
        };
        let (Some(a), Some(b)) = (median(&mut small), median(&mut large)) else {
            continue;
        };
        if !(1.55..=2.35).contains(&(b / a)) {
            continue;
        }
        let mut words = out[*idx].text.split(' ');
        let mut line = words.next().unwrap_or_default().to_owned();
        for (w, &gap) in words.zip(&row.gaps) {
            line.push_str(if gap > 0.71 * row.h { "  " } else { " " });
            line.push_str(w);
        }
        out[*idx].text = line;
    }
}

/// A word-final Farsi yeh can share its shape with an Arabic alef maksura.
/// Require an Arabic yeh in the very same word, page-level evidence of
/// Arabic spelling, and no evidence for Persian or Urdu orthography.
pub(super) fn restore_finals(lines: &mut [Reading]) {
    if !lines.iter().any(|r| r.text.contains('ی'))
        || !lines
            .iter()
            .any(|r| r.text.contains(['ة', 'أ', 'إ', 'ى', 'ً', 'ٌ', 'ٍ']))
        || lines.iter().any(|r| {
            r.text
                .contains(|c: char| "ٹڈڑںھہۂے۔ۓپژگچکۀ۰۱۲۳۴۵۶۷۸۹".contains(c))
                || r.text
                    .match_indices('ی')
                    .any(|(i, _)| r.text[i + 'ی'.len_utf8()..].starts_with(char::is_alphanumeric))
        })
    {
        return;
    }
    for r in lines.iter_mut().filter(|r| r.text.contains('ی')) {
        let mut out = String::with_capacity(r.text.len());
        let mut arabic = true;
        let mut yeh = false;
        for c in r.text.chars() {
            if !c.is_alphanumeric() {
                arabic = true;
                yeh = false;
            } else if c == 'ی' && arabic && yeh {
                out.push('ى');
                continue;
            } else {
                arabic &= ('ء'..='ي').contains(&c);
                yeh |= c == 'ي';
            }
            out.push(c)
        }
        r.text = out
    }
}
pub(super) fn resolve_dot(image: &image::RgbImage, item: &mut Reading, row: &Row) {
    let Some(rest) = item.text.strip_prefix('ح') else {
        return;
    };
    let Some(other) = row.get("pg").filter(|r| r.confidence >= 0.99) else {
        return;
    };
    let candidate = ordered(&other.text, "pg");
    if candidate.strip_prefix('ج') == Some(rest) && super::shapes::low_dot(image) {
        item.text = candidate;
        item.confidence = super::quality(other)
    }
}
