use super::{Reading, Row, Script};
use image::RgbImage;

#[derive(Clone, Copy, Debug)]
pub(super) struct Glyph {
    pub x: i32,
    pub end: i32,
    pub y: i32,
    pub bottom: i32,
}
impl Glyph {
    pub fn center(self) -> f32 {
        (self.end + self.x) as f32 * 0.5
    }
    pub fn width(self) -> i32 {
        self.end - self.x
    }
    pub fn height(self) -> i32 {
        self.bottom - self.y
    }
}

pub(super) fn project(image: &RgbImage) -> Vec<Glyph> {
    project_ink(image).0
}

pub(super) fn project_ink(image: &RgbImage) -> (Vec<Glyph>, Vec<u8>) {
    // One luminance pass into per-column extrema, then O(width) projection.
    let width = image.width() as usize;
    let mut hist = [0usize; 256];
    let mut luma = Vec::with_capacity(image.as_raw().len() / 3);
    for p in image.as_raw().chunks_exact(3) {
        let v = ((77 * p[0] as u32 + 150 * p[1] as u32 + 29 * p[2] as u32 + 128) >> 8) as u8;
        hist[v as usize] += 1;
        luma.push(v);
    }
    let quantile = |q: usize| {
        let mut n = 0;
        let target = luma.len() * q / 100;
        for (i, &v) in hist.iter().enumerate() {
            n += v;
            if n > target {
                return i as i32;
            }
        }
        255
    };
    let (lo, mid, hi) = (quantile(3), quantile(50), quantile(97));
    if hi - lo < 10 || width == 0 {
        return (vec![], vec![]);
    }
    let dark = hi - mid <= mid - lo;
    let palette: [u8; 256] = std::array::from_fn(|i| {
        let ink = if dark { hi - i as i32 } else { i as i32 - lo };
        (ink * 255 / (hi - lo)).clamp(0, 255) as u8
    });
    let mut cols = vec![(i32::MAX, -1); width];
    for (y, r) in luma.chunks_exact_mut(width).enumerate() {
        for (col, v) in cols.iter_mut().zip(r) {
            *v = palette[*v as usize];
            if *v > 120 {
                col.0 = col.0.min(y as i32);
                col.1 = y as i32 + 1;
            }
        }
    }
    let mut glyphs: Vec<Glyph> = Vec::new();
    for (x, (y, bottom)) in cols.into_iter().enumerate() {
        if bottom < 0 {
            continue;
        }
        let x = x as i32;
        if let Some(last) = glyphs.last_mut().filter(|g| g.end == x) {
            last.end += 1;
            last.y = last.y.min(y);
            last.bottom = last.bottom.max(bottom);
        } else {
            glyphs.push(Glyph {
                x,
                end: x + 1,
                y,
                bottom,
            });
        }
    }
    (glyphs, luma)
}

// A regular grid must account for *every* glyph and space. Otherwise leave
// the reading untouched. This avoids inferring blank columns in prose.
fn monospaced(text: &str, glyphs: &[Glyph]) -> Option<String> {
    if glyphs.len() < 5 {
        return None;
    }
    let symbols: Vec<_> = text
        .chars()
        .enumerate()
        .filter(|&(_, c)| c != ' ')
        .collect();
    if symbols.len() != glyphs.len() {
        return None;
    }
    let gap = |i: usize| glyphs[i + 1].center() - glyphs[i].center();
    let mut plain: Vec<_> = symbols
        .windows(2)
        .enumerate()
        .filter(|(_, p)| p[1].0 == p[0].0 + 1)
        .map(|(i, _)| gap(i))
        .collect();
    if plain.len() < 3 {
        return None;
    }
    plain.sort_unstable_by(f32::total_cmp);
    let pitch = 0.5 * (plain[(plain.len() - 1) / 2] + plain[plain.len() / 2]);
    let mut x = 0.;
    let mut advances = vec![0.];
    for i in 0..glyphs.len() - 1 {
        let cells = (gap(i) / pitch).round().max(1.);
        if cells > 6.
            || cells < (symbols[i + 1].0 - symbols[i].0) as f32
            || (cells > 1. && symbols[i + 1].0 == symbols[i].0 + 1)
        {
            return None;
        }
        x += cells;
        advances.push(x);
    }
    if x == symbols.last()?.0 as f32 {
        return None;
    }
    let mx = advances.iter().sum::<f32>() / advances.len() as f32;
    let my = glyphs.iter().map(|g| g.center()).sum::<f32>() / glyphs.len() as f32;
    let mut cov = 0.;
    let mut var = 0.;
    for (&x, g) in advances.iter().zip(glyphs) {
        cov += (x - mx) * (g.center() - my);
        var += (x - mx).powi(2);
    }
    if var <= 0. {
        return None;
    }
    let step = cov / var;
    let mut out = String::new();
    for (i, &x) in advances.iter().enumerate() {
        let residual = glyphs[i].center() - my - (x - mx) * step;
        if residual.abs() > 0.19 * step {
            return None;
        }
        if i > 0 {
            let count = x - advances[i - 1];
            if (gap(i - 1) / step - count).abs() > 0.26 {
                return None;
            }
            out.extend(std::iter::repeat_n(' ', count as usize - 1));
        }
        out.push(symbols[i].1);
    }
    Some(out)
}

pub(super) fn apply(
    image: &RgbImage,
    item: &mut Reading,
    row: &Row,
    script: Script,
    underdots: bool,
) {
    if image.width() < 4
        || image.height() < 4
        || image.as_raw().len() > 12_000_000
        || item.text.is_empty()
    {
        return;
    }
    if !matches!(
        script,
        Script::Latin | Script::Cyrillic | Script::Greek | Script::Han | Script::Hangul
    ) {
        return;
    }
    let (glyphs, pixels) = project_ink(image);
    if glyphs.is_empty() {
        return;
    }
    if script == Script::Han {
        super::east::revise(item, row, &glyphs, &pixels, image.width() as usize);
        return;
    }
    if script == Script::Hangul
        && let Some(pg) = row
            .values()
            .find(|r| r.text.starts_with('“') || r.text.trim_end().ends_with('”'))
    {
        super::cjk_marks::korean(
            &mut item.text,
            &pg.text,
            &glyphs,
            &pixels,
            image.width() as usize,
        );
    }
    if underdots && script == Script::Latin {
        super::tones::revise(&mut item.text, &pixels, image.width() as usize)
    }
    if script == Script::Latin
        && let Some(pg) = row.get("pg")
    {
        super::accents::revise(&mut item.text, &pixels, image.width() as usize, &glyphs);
        super::tones::capital(&mut item.text, &pg.text, &pixels, image.width() as usize);
    }
    if script == Script::Cyrillic
        && item.text.matches('—').count() == 1
        && row.values().filter(|r| r.text.contains('–')).count() >= 2
        && let Some(i) = item
            .text
            .chars()
            .filter(|&c| c != ' ')
            .position(|c| c == '—')
        && i > 0
        && i + 1 < glyphs.len()
    {
        let height = glyphs[i - 1].height().max(glyphs[i + 1].height()) as f32;
        if (glyphs[i].height() as f32) < 0.22 * height
            && (0.48..0.99).contains(&(glyphs[i].width() as f32 / height))
        {
            item.text = item.text.replace('—', "–");
        }
    }
    if let Some(s) = monospaced(&item.text, &glyphs) {
        item.text = s
    }
    if item.text.contains('-') && item.text.chars().filter(|c| *c != ' ').count() == glyphs.len() {
        let max_h = glyphs.iter().map(|g| g.height()).max().unwrap_or_default() as f32;
        let mut next = glyphs.iter();
        item.text = item
            .text
            .chars()
            .map(|c| {
                if c != ' '
                    && let Some(g) = next.next()
                    && c == '-'
                    && g.width() as f32 > 0.56 * max_h
                    && (g.height() as f32) < 0.2 * max_h
                {
                    '–'
                } else {
                    c
                }
            })
            .collect()
    }
    if script == Script::Latin
        && let Some(pg) = row.get("pg")
        && pg.confidence >= 0.985
        && let Some(first) = glyphs.first()
        && first.height() >= 16
        && (1.01..1.78).contains(&(first.width() as f32 / first.height() as f32))
    {
        for (prefix, ligature) in [("CE", 'Œ'), ("OE", 'Œ'), ("ce", 'œ'), ("oe", 'œ')] {
            if item.text.starts_with(prefix)
                && pg.text.starts_with(ligature)
                && item.text.strip_prefix(prefix) == pg.text.strip_prefix(ligature)
            {
                item.text = pg.text.clone();
                break;
            }
        }
    }
}

/// Ask a wider alphabet to resolve an apparent Latin ascender with a hook.
/// Agreement among models with incomplete alphabets is not enough evidence
/// for plain b, d or k. This probe cannot change the text by itself.
pub fn hook_candidate(image: &RgbImage, text: &str) -> bool {
    if !text.contains(['b', 'd', 'k', 'B', 'D', 'K'])
        || image.as_raw().len() > 1_500_000
        || image.height() < 16
    {
        return false;
    }
    let (glyphs, pixels) = project_ink(image);
    let Some(top) = glyphs.iter().map(|g| g.y).min() else {
        return false;
    };
    let width = image.width() as usize;
    let h = glyphs.iter().map(|g| g.bottom).max().unwrap_or_default() - top;
    if h < 14 {
        return false;
    }
    let letters: Vec<_> = text.chars().filter(|c| !c.is_whitespace()).collect();
    let candidates: Vec<_> = letters
        .iter()
        .enumerate()
        .filter(|(_, c)| "bdkBDK".contains(**c))
        .collect();
    for (i, g) in glyphs.iter().enumerate() {
        let aligned = |j: usize| {
            if glyphs.len() == letters.len() {
                i == j
            } else {
                ((i as f32 + 0.5) / glyphs.len() as f32 - (j as f32 + 0.5) / letters.len() as f32)
                    .abs()
                    < 0.095
            }
        };
        if !candidates.iter().any(|&(j, _)| aligned(j)) {
            continue;
        }
        if g.height() < 14
            || g.height() * 10 < h * 6
            || (g.y - top) * 5 > h
            || g.width() * 3 < g.height()
        {
            continue;
        }
        // A hook curves right from the long stem, so at least one of its
        // upper rows contains a detached stroke over an empty zone.
        let hi = g.height();
        let ink = |x: i32, y: i32| pixels[(g.y + y) as usize * width + x as usize] > 120;
        for y in 1..=hi / 5 {
            let Some(left) = (g.x..g.end).find(|&x| ink(x, y)) else {
                continue;
            };
            let Some(gap) = (left + 1..g.end).find(|&x| !ink(x, y)) else {
                continue;
            };
            let Some(right) = (gap + 1..g.end).find(|&x| ink(x, y)) else {
                continue;
            };
            if (right - left) * 10 < hi || (right - left) * 2 > hi {
                continue;
            }
            let clear = (hi / 5 + 1..=hi * 3 / 10).all(|y| !ink(right, y));
            let crossbar = (hi * 3 / 10..=hi / 2).any(|y| (left..=right).all(|x| ink(x, y)));
            if !clear || crossbar {
                continue;
            }
            let stem = ((left - hi / 8).max(g.x)..=gap).any(|x| {
                let rows = hi / 4..hi * 7 / 10;
                rows.clone().filter(|&y| ink(x, y)).count() * 4 >= rows.len() * 3
            });
            if stem {
                return true;
            }
        }
    }
    false
}
