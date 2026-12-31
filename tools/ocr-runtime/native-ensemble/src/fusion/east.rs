//! Horizontal CJK spacing from projected ink, not a Latin word-break model.
//! A glyph can have several disconnected radicals. Match them to characters
//! by minimizing the discrepancy to expected glyph widths on this line.
use super::{Reading, Row, Script, compact_script, optical::Glyph};
use unicode_script::UnicodeScript;

fn width_target(c: char) -> f32 {
    match c {
        '・' | '·' | '。' | ':' | '，' | '：' => 0.19,
        '（' | '）' => 0.34,
        c if c.is_ascii_alphanumeric() || matches!(c, '０'..='９') => 0.58,
        '-' => 0.35,
        _ => 0.91,
    }
}

fn match_cells(chars: &[char], g: &[Glyph], h: f32) -> Option<Vec<Glyph>> {
    let n = chars.len();
    let m = g.len();
    // Bound all allocations and work; each state expands at most 6 candidates.
    if !(2..=100).contains(&n) || m < n || m > n * 6 {
        return None;
    }
    let mut previous = vec![f32::INFINITY; m + 1];
    let mut next = previous.clone();
    let mut back = vec![0u8; n * (m + 1)];
    previous[0] = 0.;
    for (k, &c) in chars.iter().enumerate() {
        let target = width_target(c);
        next.fill(f32::INFINITY);
        for i in k..=(m - n + k).min(k * 6) {
            if previous[i] > 0.13 * n as f32 {
                continue;
            }
            let mut inside = 0.;
            for j in i..=(i + 5).min(m - n + k) {
                let width = (g[j].end - g[i].x) as f32 / h;
                if width > 1.45 {
                    break;
                }
                if j > i {
                    inside = f32::max(inside, (g[j].x - g[j - 1].end) as f32 / h)
                }
                let cost =
                    previous[i] + (width - target).powi(2) + 4. * (inside - 0.15).max(0.).powi(2);
                if cost < next[j + 1] {
                    next[j + 1] = cost;
                    back[k * (m + 1) + j + 1] = (j - i + 1) as u8;
                }
            }
        }
        std::mem::swap(&mut previous, &mut next);
    }
    if previous[m] > 0.13 * n as f32 {
        return None;
    }
    let mut cells = Vec::with_capacity(n);
    let mut j = m;
    for k in (0..n).rev() {
        let size = back[k * (m + 1) + j] as usize;
        if size == 0 || size > j {
            return None;
        }
        let mut cell = g[j - size];
        for sub in &g[j - size + 1..j] {
            cell.end = sub.end;
            cell.y = cell.y.min(sub.y);
            cell.bottom = cell.bottom.max(sub.bottom);
        }
        cells.push(cell);
        j -= size;
    }
    cells.reverse();
    Some(cells)
}

fn clusters(pitch: &[f32]) -> Option<f32> {
    if pitch.len() < 4 {
        return None;
    }
    let mut sorted = pitch.to_vec();
    sorted.sort_unstable_by(f32::total_cmp);
    let i = sorted
        .windows(2)
        .enumerate()
        .max_by(|a, b| (a.1[1] - a.1[0]).total_cmp(&(b.1[1] - b.1[0])))?
        .0;
    let (a, b) = sorted.split_at(i + 1);
    let last = *a.last()?;
    (a.len() >= 2
        && b.len() >= 2
        && a[0] > 0.93
        && last < 1.25
        && last - a[0] < 0.16
        && b.last()? - b[0] < 0.16
        && b[0] - last > 0.15)
        .then_some(b[0])
}

fn code_edges(s: &str, token: &str) -> Option<[bool; 2]> {
    let (before, after) = s.split_once(token)?;
    if before.ends_with(|c: char| c.is_ascii_alphanumeric())
        || after.starts_with(|c: char| c.is_ascii_alphanumeric())
    {
        return None;
    }
    Some([before.ends_with(' '), after.starts_with(' ')])
}

fn code_gaps(chars: &[char], spaces: &mut [usize], gaps: &[f32], pitch: &[f32], row: &Row) {
    let mut index = 0;
    while index < chars.len() {
        if !chars[index].is_ascii_alphanumeric() {
            index += 1;
            continue;
        }
        let start = index;
        while index < chars.len()
            && (chars[index].is_ascii_alphanumeric()
                || (chars[index] == '-' && chars.get(index + 1).is_some_and(char::is_ascii_digit)))
        {
            index += 1;
        }
        if !chars[start..index].iter().any(char::is_ascii_digit) {
            continue;
        }
        let token = chars[start..index].iter().collect::<String>();
        let number = token.chars().all(|c| c.is_ascii_digit());
        let internal = &gaps[start..index - 1];
        if !number && (token.len() < 3 || internal.iter().any(|&v| v > 0.28)) {
            continue;
        }
        let pg = row.get("pg").and_then(|r| code_edges(&r.text, &token));
        if number && pg.is_none() {
            continue;
        }
        let [mut left, mut right] = pg.unwrap_or_default();
        // A misread ideograph can attach a spurious Latin letter to the
        // code. Accept an edge independently seen by two other readers,
        // still subject to the same glyph spacing requirements below.
        if !number && (!left || !right) {
            let mut votes = [0u8; 2];
            for sides in ["base", "latin", "world", "korean", "rtl"]
                .into_iter()
                .filter_map(|name| row.get(name))
                .filter(|r| super::quality(r) >= 0.5)
                .filter_map(|r| code_edges(&r.text, &token))
            {
                votes[0] += u8::from(sides[0]);
                votes[1] += u8::from(sides[1]);
            }
            left |= votes[0] >= 2;
            right |= votes[1] >= 2;
        }
        for (i, supported) in [(start.wrapping_sub(1), left), (index - 1, right)] {
            if i >= gaps.len()
                || !chars[i..=i + 1]
                    .iter()
                    .any(|&c| compact_script(c) == Script::Han)
            {
                continue;
            }
            if (number && (0.32..0.85).contains(&gaps[i]) && pitch[i] > 1.04)
                || (!number && supported && gaps[i] > 0.37)
            {
                spaces[i] = spaces[i].max(1);
            }
        }
    }
}

pub(super) fn revise(r: &mut Reading, row: &Row, g: &[Glyph], ink: &[u8], width: usize) {
    let h = (g.iter().map(|b| b.bottom).max().unwrap_or_default()
        - g.iter().map(|b| b.y).min().unwrap_or_default()) as f32;
    if h < 20. || r.text.chars().any(|c| c.is_whitespace() && c != ' ') {
        return;
    }
    super::cjk_marks::ideographic(&mut r.text, g, ink, width, h);
    if let Some(pg) = row.get("pg") {
        super::cjk_marks::embedded(&mut r.text, &pg.text, g, h)
    }
    let mut chars = Vec::new();
    let mut spaces = Vec::new();
    for c in r.text.chars() {
        if c == ' ' {
            let Some(v) = spaces.last_mut() else { return };
            *v += 1;
        } else {
            chars.push(c);
            spaces.push(0usize)
        }
    }
    let Some(cells) = match_cells(&chars, g, h) else {
        return;
    };
    for (c, &cell) in chars.iter_mut().zip(&cells) {
        if *c == '莓' && super::cjk_marks::mother_component(cell, ink, width) {
            *c = '苺'
        }
    }
    let pitch: Vec<_> = cells
        .windows(2)
        .map(|p| (p[1].center() - p[0].center()) / h)
        .collect();
    let gaps: Vec<_> = cells
        .windows(2)
        .map(|p| (p[1].x - p[0].end) as f32 / h)
        .collect();
    if chars.iter().all(|&c| compact_script(c) == Script::Han)
        && let Some(limit) = clusters(&pitch)
        && pitch
            .iter()
            .zip(&gaps)
            .all(|(&p, &g)| p < limit || g > 0.235)
    {
        for (i, p) in pitch.iter().enumerate() {
            if *p >= limit {
                spaces[i] = spaces[i].max(1)
            }
        }
    }
    let support = row.get("pg").map_or("", |r| r.text.as_str());
    for i in 1..chars.len() {
        if matches!(chars[i], '０'..='９')
            && chars[i - 1].is_ascii_digit()
            && pitch[i - 1] < 0.76
            && gaps[i - 1] < 0.28
        {
            let digit = char::from_u32(chars[i] as u32 - '０' as u32 + '0' as u32).unwrap();
            let pair: String = [chars[i - 1], digit].into_iter().collect();
            if support.contains(&pair) && row.get("base").is_some_and(|r| r.text.contains(&pair)) {
                chars[i] = digit;
            }
        }
    }
    code_gaps(&chars, &mut spaces, &gaps, &pitch, row);
    let mut advances: Vec<_> = chars
        .windows(2)
        .enumerate()
        .filter_map(|(i, p)| (p.iter().all(char::is_ascii_digit)).then_some(pitch[i]))
        .collect();
    if advances.len() >= 3 {
        advances.sort_unstable_by(f32::total_cmp);
        let unit = advances[advances.len() / 2];
        let wide: Vec<_> = gaps.iter().copied().filter(|v| *v > 0.6).collect();
        if (0.48..0.74).contains(&unit)
            && wide.len() >= 2
            && wide.iter().copied().fold(0., f32::max)
                < 1.2 * wide.iter().copied().fold(f32::INFINITY, f32::min)
            && chars.windows(2).enumerate().any(|(i, p)| {
                p.iter().all(char::is_ascii_digit) && gaps[i] > 0.6 && pitch[i] > 1.8 * unit
            })
        {
            for (i, &gap) in gaps.iter().enumerate() {
                if gap > 0.59 && spaces[i] == 1 {
                    spaces[i] = 2;
                }
            }
        }
    }
    if !chars
        .iter()
        .any(|c| matches!(c.script(), Script::Katakana | Script::Hiragana))
        && support.matches('.').count() == 1
    {
        for i in 1..chars.len() - 1 {
            if chars[i] == '・'
                && (0.06..0.21).contains(&(cells[i].width() as f32 / h))
                && gaps[i - 1..=i].iter().all(|v| (0.29..0.47).contains(v))
            {
                chars[i] = '·';
                spaces[i - 1] = spaces[i - 1].max(1);
                spaces[i] = spaces[i].max(1);
            }
        }
    }
    r.text.clear();
    for (c, n) in chars.into_iter().zip(spaces) {
        r.text.push(c);
        r.text.extend(std::iter::repeat_n(' ', n));
    }
}

/// Another line in the same type size can calibrate a double space if it
/// contains a numerical grid with regular advances. Never widen a single
/// isolated gap without this second source of evidence.
pub(super) fn shared_gaps(lines: &[super::Line], readings: &mut [Reading]) {
    let Some((line, _)) = lines.iter().zip(readings.iter()).find(|(_, r)| {
        r.text.matches("  ").count() >= 2
            && r.text.chars().filter(char::is_ascii_digit).count() >= 4
            && r.text.chars().any(|c| compact_script(c) == Script::Han)
    }) else {
        return;
    };
    let size = line.crop.height() as f32;
    for (line, r) in lines.iter().zip(readings) {
        if !(0.83..1.2).contains(&(line.crop.height() as f32 / size))
            || r.text.contains("  ")
            || !r.text.contains(' ')
            || !r
                .text
                .chars()
                .all(|c| compact_script(c) == Script::Han || c == ' ')
        {
            continue;
        }
        let g = super::optical::project(&line.crop);
        let h = (g.iter().map(|b| b.bottom).max().unwrap_or_default()
            - g.iter().map(|b| b.y).min().unwrap_or_default()) as f32;
        let chars: Vec<_> = r.text.chars().filter(|&c| c != ' ').collect();
        let Some(cells) = match_cells(&chars, &g, h) else {
            continue;
        };
        let mut j = 0;
        let mut corrected = String::new();
        for c in r.text.chars() {
            if c == ' ' {
                if j > 0 && j < cells.len() && (cells[j].x - cells[j - 1].end) as f32 > 0.59 * h {
                    corrected.push(' ')
                }
            } else {
                j += 1
            }
            corrected.push(c)
        }
        r.text = corrected;
    }
}

#[test]
fn code_spacing_uses_independent_votes_per_edge_and_visible_ink_gaps() {
    let read = |s: &str| Reading {
        text: s.into(),
        confidence: 0.7,
    };
    let mut row = Row::from([
        ("pg".into(), read("XB-52")),
        ("base".into(), read("D B-52 ")),
        ("world".into(), read("DB-52 B")),
    ]);
    let measure = |row: &Row, gap| {
        let chars: Vec<_> = "門B-52室".chars().collect();
        let mut spaces = [0; 6];
        code_gaps(
            &chars,
            &mut spaces,
            &[gap, 0.1, 0.1, 0.1, 0.46],
            &[1.; 5],
            row,
        );
        spaces
    };
    assert_eq!(measure(&row, 0.42), [0; 6]);
    row.insert("world".into(), read("D B-52"));
    assert_eq!(measure(&row, 0.42), [1, 0, 0, 0, 0, 0]);
    assert_eq!(measure(&row, 0.15), [0; 6]);
    row.insert("korean".into(), read("B-52 Z"));
    assert_eq!(measure(&row, 0.15), [0, 0, 0, 0, 1, 0]);
}

#[test]
fn sparse_latin_noise_does_not_break_han_column_spacing() {
    use super::{Line, fuse};
    let read = |s: &str, confidence| Reading {
        text: s.into(),
        confidence,
    };
    let line = |runs: &[(u32, u32)]| Line {
        crop: image::RgbImage::from_fn(160, 28, |x, y| {
            let ink = (4..24).contains(&y) && runs.iter().any(|&(a, b)| (a..b).contains(&x));
            image::Rgb([if ink { 0 } else { 255 }; 3])
        }),
        points: [[0.; 2]; 4],
    };
    let lines = [
        line(&[
            (2, 20),
            (22, 40),
            (56, 66),
            (68, 78),
            (80, 90),
            (106, 116),
            (118, 128),
            (130, 140),
        ]),
        line(&[(2, 20), (22, 40), (56, 74), (76, 94)]),
    ];
    let mut rows = [
        Row::from([("small".into(), read("编号 324 876", 0.99))]),
        Row::from([("small".into(), read("高山 流水", 0.99))]),
    ];
    let measured = fuse(&lines, &rows);
    assert_eq!(measured[0].text, "编号  324  876");
    assert_eq!(measured[1].text, "高山  流水");
    rows[0].extend([
        ("pg".into(), read("AB 324 876", 0.88)),
        ("latin".into(), read("G 324 876", 0.98)),
        ("base".into(), read("G 324 876", 0.95)),
    ]);
    let refined = fuse(&lines, &rows);
    assert!(refined.iter().zip(measured).all(|(a, b)| a.text == b.text));
    // Full corroboration still allows a different local script.
    rows[0].insert("latin".into(), read("AB 324 876", 0.98));
    assert_eq!(
        super::scripts::Page::infer(&rows).local(&rows[0]),
        Script::Latin
    );
}
