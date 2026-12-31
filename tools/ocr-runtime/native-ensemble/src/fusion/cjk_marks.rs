//! Distinguish visually similar punctuation only where the stroke spans
//! and neighbouring character advances support the candidate.
use super::{Script, compact_script, optical::Glyph, shapes::components};

pub(super) fn korean(text: &mut String, support: &str, g: &[Glyph], ink: &[u8], width: usize) {
    if g.len() < 6
        || !text.starts_with(['"', '“'])
        || !text.ends_with(['"', '”'])
        || text.chars().count() < 4
        || !(support.starts_with('“') || support.ends_with('”'))
    {
        return;
    }
    let top = g.iter().map(|r| r.y).min().unwrap_or_default();
    let h = (g.iter().map(|r| r.bottom).max().unwrap_or_default() - top) as f32;
    if h < 20. {
        return;
    }
    let shapes = components(ink, width, 121);
    for pair in [&g[..2], &g[g.len() - 2..]] {
        if (pair[1].x - pair[0].end) as f32 > 0.14 * h {
            return;
        }
        for &r in pair {
            if (r.y - top) as f32 >= 0.28 * h
                || !(0.13..0.4).contains(&(r.height() as f32 / h))
                || !(0.04..0.23).contains(&(r.width() as f32 / h))
            {
                return;
            }
            if !shapes.iter().any(|a| {
                a.rect.x == r.x
                    && a.rect.end == r.end
                    && a.rect.y == r.y
                    && a.rect.bottom == r.bottom
                    && a.slope < -0.44
            }) {
                return;
            }
        }
    }
    if text.ends_with('"') {
        text.replace_range(text.len() - 1.., "”");
    }
    if text.starts_with('"') {
        text.replace_range(..1, "“");
    }
}

pub(super) fn ideographic(text: &mut String, g: &[Glyph], ink: &[u8], width: usize, h: f32) {
    if g.len() < 6
        || !text.ends_with(['」', '』', '】', '）', '》', '〉'])
        || !text.starts_with(['「', '『', '【', '（', '《', '〈'])
    {
        return;
    }
    let mut chars: Vec<_> = text.chars().collect();
    let n = chars.len();
    if n < 6
        || !matches!(chars[n - 2], '?' | '!')
        || chars[1..n - 2]
            .iter()
            .any(|&c| compact_script(c) != Script::Han && !"、。·.，：；".contains(c))
    {
        return;
    }
    let mark = g[g.len() - 2];
    let last = g[g.len() - 3];
    let pitch = (last.end - g[1].x) as f32 / (n - 3) as f32;
    if !(0.88..1.46).contains(&(pitch / h))
        || !(0.45..0.85).contains(&((mark.center() - last.end as f32) / pitch))
        || !(0.45..0.95).contains(&((g[g.len() - 1].x as f32 - mark.center()) / pitch))
        || !(0.64..1.08).contains(&(mark.height() as f32 / h))
    {
        return;
    }
    chars[n - 2] = if chars[n - 2] == '?' { '？' } else { '！' };
    let top = g.iter().map(|r| r.y).min().unwrap_or_default();
    for i in 1..n - 2 {
        if !matches!(chars[i], '.' | '·')
            || compact_script(chars[i - 1]) != Script::Han
            || compact_script(chars[i + 1]) != Script::Han
        {
            continue;
        }
        let approx = g[1].x as f32 + (i as f32 - 0.5) * pitch;
        let mut candidates = g
            .windows(3)
            .filter(|p| (p[1].center() - approx).abs() < 0.20 * pitch);
        let Some(p) = candidates.next() else { continue };
        if candidates.next().is_some() {
            continue;
        }
        let r = p[1];
        let spacing = (r.x - p[0].end).min(p[2].x - r.end);
        if (spacing as f32) < 0.34 * pitch
            || !(0.04..0.20).contains(&(r.width() as f32 / h))
            || r.height() as f32 <= 1.25 * r.width() as f32
            || r.height() as f32 >= 0.3 * h
            || !(0.53..0.68).contains(&(((r.y + r.bottom) / 2 - top) as f32 / h))
        {
            continue;
        }
        let mass = |a: i32, b: i32| {
            (a..b)
                .map(|y| {
                    ink[y as usize * width + r.x as usize..y as usize * width + r.end as usize]
                        .iter()
                        .map(|&v| v as u64)
                        .sum::<u64>()
                })
                .sum::<u64>()
        };
        let half = r.height() / 2;
        if mass(r.y, r.y + half) > mass(r.bottom - half, r.bottom) {
            chars[i] = '，'
        }
    }
    *text = chars.into_iter().collect();
}

/// With the grass radical, 母 and 每 differ by a horizontal bar. Demand a
/// stable four-peak profile over the entire cell at three thresholds.
pub(super) fn mother_component(g: Glyph, pixels: &[u8], width: usize) -> bool {
    if g.width().min(g.height()) < 26
        || !(0.80..1.17).contains(&(g.width() as f32 / g.height() as f32))
    {
        return false;
    }
    [105, 130, 155].into_iter().all(|threshold| {
        let mut peaks = vec![];
        let mut start = None;
        for i in 0..=g.height() {
            let y = (g.y + i) as usize;
            if i < g.height()
                && pixels[y * width + g.x as usize..y * width + g.end as usize]
                    .iter()
                    .filter(|&&v| v > threshold)
                    .count() as f32
                    > 0.55 * g.width() as f32
            {
                start.get_or_insert(i);
            } else if let Some(first) = start.take() {
                peaks.push((first + i - 1) as f32 / (2. * g.height() as f32));
            }
        }
        peaks.len() == 4
            && (0.06..0.20).contains(&peaks[0])
            && (0.24..0.37).contains(&peaks[1])
            && (0.49..0.59).contains(&peaks[2])
            && (0.74..0.89).contains(&peaks[3])
    })
}

/// A complete grid fit can fail on a merged radical away from the code.
/// In that case look for a unique run of narrow Latin cells in the line.
pub(super) fn embedded(text: &mut String, support: &str, g: &[Glyph], h: f32) {
    use unicode_normalization::UnicodeNormalization;
    static PATTERN: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"[A-Za-zＡ-Ｚａ-ｚ]+(?:[-－]?[0-9０-９]+)+").unwrap()
    });
    if !text.chars().any(|c| c.is_ascii_digit()) {
        return;
    }
    let mut found = PATTERN.find_iter(text);
    let Some(token) = found.next() else { return };
    if found.next().is_some() {
        return;
    }
    let (a, b) = (token.start(), token.end());
    let plain: String = token.as_str().nfkc().collect();
    let Some((before, after)) = support.split_once(&plain) else {
        return;
    };
    let left = text[..a]
        .chars()
        .next_back()
        .is_some_and(|c| compact_script(c) == Script::Han)
        && before.ends_with(' ');
    let right = text[b..]
        .chars()
        .next()
        .is_some_and(|c| compact_script(c) == Script::Han)
        && after.starts_with(' ');
    let n = plain.len();
    if !(3..=g.len()).contains(&n) || (!left && !right) {
        return;
    }
    let mut matches = g.windows(n).enumerate().filter(|(i, part)| {
        if *i == 0 && a > 0 || i + n == g.len() && b < text.len() {
            return false;
        }
        part.iter().zip(plain.chars()).all(|(r, c)| {
            let height = r.height() as f32 / h;
            (0.16..=0.89).contains(&(r.width() as f32 / h))
                && if c == '-' {
                    height < 0.23
                } else {
                    (0.56..=1.2).contains(&height)
                }
        }) && part.windows(2).all(|p| {
            (p[1].x - p[0].end) as f32 <= 0.28 * h
                && (0.28..=0.83).contains(&((p[1].center() - p[0].center()) / h))
        })
    });
    let Some((i, part)) = matches.next() else {
        return;
    };
    if matches.next().is_some() {
        return;
    }
    let mut gaps: Vec<_> = part.windows(2).map(|p| p[1].x - p[0].end).collect();
    gaps.sort_unstable();
    let limit = (0.37 * h).max((gaps[(n - 2) / 2] + gaps[(n - 1) / 2]) as f32);
    let left = left && i > 0 && (g[i].x - g[i - 1].end) as f32 >= limit;
    let right = right && i + n < g.len() && (g[i + n].x - g[i + n - 1].end) as f32 >= limit;
    if !left && !right {
        return;
    }
    if token.as_str() != plain {
        if !token.as_str().chars().any(|c| c.is_ascii_digit())
            || token
                .as_str()
                .chars()
                .zip(plain.chars())
                .any(|(x, y)| x != y && !y.is_ascii_digit())
        {
            return;
        }
        let mut advances = plain
            .as_bytes()
            .windows(2)
            .zip(part.windows(2))
            .filter(|(t, _)| t.iter().all(u8::is_ascii_digit))
            .map(|(_, p)| p[1].center() - p[0].center());
        let Some(first) = advances.next() else { return };
        let (lo, hi) = advances.fold((first, first), |(a, b), v| (a.min(v), b.max(v)));
        if hi >= 0.76 * h || hi - lo >= 0.12 * h {
            return;
        }
    }
    text.replace_range(
        a..b,
        &format!(
            "{}{}{}",
            if left { " " } else { "" },
            plain,
            if right { " " } else { "" }
        ),
    )
}
