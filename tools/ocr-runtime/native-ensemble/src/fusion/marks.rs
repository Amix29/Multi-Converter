//! Resolve small punctuation and ligature ambiguities from their ink.
//! The network sees a single isolated 24×24 patch. Its logits are compared
//! only within the set of marks allowed by the surrounding text and geometry.
use super::{
    Line, Reading, Script, compact_script,
    optical::{Glyph, project_ink},
};
use anyhow::{Result, ensure};
use ort::{session::Session, value::Tensor};

const ALPHABET: [&str; 26] = [
    "'", "’", "‘", "\"", "“", "”", "„", "¡", "!", "i", "l", "I", "í", "ï", "ì", "Œ", "Æ", "E", "œ",
    "æ", "e", "…", "...", "¿", "?", "|",
];

fn union(a: Glyph, b: Glyph) -> Glyph {
    Glyph {
        x: a.x,
        end: b.end,
        y: a.y.min(b.y),
        bottom: a.bottom.max(b.bottom),
    }
}

struct Ink<'a> {
    width: usize,
    pixels: &'a [u8],
}

impl Ink<'_> {
    fn patch(&self, g: Glyph) -> Vec<f32> {
        let mut out = vec![0.; 24 * 24];
        let h = self.pixels.len() / self.width;
        let rows = (g.y - 1).max(0) as usize..((g.bottom + 1) as usize).min(h);
        let crop = |y| &self.pixels[y * self.width + g.x as usize..y * self.width + g.end as usize];
        let peak = rows
            .clone()
            .flat_map(crop)
            .copied()
            .max()
            .unwrap_or_default();
        if peak == 0 {
            return out;
        }
        let (mut left, mut top, mut right, mut bottom) = (self.width, h, 0, 0);
        for y in rows {
            for (dx, &v) in crop(y).iter().enumerate() {
                if v as f32 > 0.38 * peak as f32 {
                    let x = g.x as usize + dx;
                    left = left.min(x);
                    top = top.min(y);
                    right = right.max(x + 1);
                    bottom = bottom.max(y + 1);
                }
            }
        }
        let (w, h) = (right - left, bottom - top);
        let scale = |v: usize| (12. + 10. * v as f64 / w.max(h) as f64).round_ties_even() as usize;
        let (tw, th) = (scale(w), scale(h));
        let sample = |i: usize, len: usize, target: usize| {
            let x =
                ((i as f32 + 0.5) * len as f32 / target as f32 - 0.5).clamp(0., (len - 1) as f32);
            (x as usize, (x as usize + 1).min(len - 1), x.fract())
        };
        for y in 0..th {
            let (y0, y1, fy) = sample(y, h, th);
            for x in 0..tw {
                let (x0, x1, fx) = sample(x, w, tw);
                let at = |row| {
                    let a = (top + row) * self.width + left;
                    self.pixels[a + x0] as f32 * (1. - fx) + self.pixels[a + x1] as f32 * fx
                };
                out[((24 - th) / 2 + y) * 24 + (24 - tw) / 2 + x] =
                    (at(y0) * (1. - fy) + at(y1) * fy) / peak as f32;
            }
        }
        out
    }

    fn classify(
        &self,
        session: &mut Session,
        g: Glyph,
        set: &[usize],
    ) -> Result<(&'static str, f32)> {
        let patch = Tensor::from_array(([1usize, 1, 24, 24], self.patch(g)))?;
        let outputs = session.run(ort::inputs!["patch"=>patch])?;
        let (_, logits) = outputs[0].try_extract_tensor::<f32>()?;
        restricted(logits, set)
    }
}

fn restricted(logits: &[f32], set: &[usize]) -> Result<(&'static str, f32)> {
    ensure!(
        logits.len() == ALPHABET.len(),
        "unexpected punctuation alphabet"
    );
    let best = *set
        .iter()
        .max_by(|a, b| logits[**a].total_cmp(&logits[**b]))
        .expect("static, non-empty mark class");
    let sum = set
        .iter()
        .map(|&i| (logits[i] - logits[best]).exp())
        .sum::<f32>();
    Ok((ALPHABET[best], sum.recip()))
}

fn quotes(
    ink: &Ink<'_>,
    session: &mut Session,
    text: &mut String,
    glyphs: &[Glyph],
    top: f32,
    height: f32,
) -> Result<()> {
    let count = |c: char| match c {
        '"' | '“' | '”' => 2,
        '\'' | '’' | '‘' => 1,
        _ => 0usize,
    };
    let marks: Vec<_> = glyphs
        .iter()
        .copied()
        .filter(|g| {
            let h = g.height() as f32;
            (g.y as f32) < top + 0.31 * height
                && h > 0.08 * height
                && h < 0.41 * height
                && (g.width() as f32) < 0.34 * height
                && (g.bottom as f32) < top + 0.58 * height
        })
        .collect();
    if marks.len() != text.chars().map(count).sum::<usize>() {
        return Ok(());
    }
    let mut pos = 0;
    let mut fixed = String::with_capacity(text.len());
    for c in text.chars() {
        let n = count(c);
        if n > 0 && !matches!(c, '“' | '”') {
            let (symbol, prob) = if n == 2 {
                ink.classify(session, union(marks[pos], marks[pos + 1]), &[3, 4, 5])?
            } else {
                ink.classify(session, marks[pos], &[0, 1, 2])?
            };
            if prob > if n == 2 { 0.78 } else { 0.64 } {
                fixed.push_str(symbol)
            } else {
                fixed.push(c)
            }
        } else {
            fixed.push(c)
        }
        pos += n;
    }
    *text = fixed;
    Ok(())
}

fn ellipses(
    ink: &Ink<'_>,
    session: &mut Session,
    text: &mut String,
    glyphs: &[Glyph],
    top: f32,
    height: f32,
) -> Result<()> {
    let dots: Vec<_> = glyphs
        .iter()
        .copied()
        .filter(|g| (g.height() as f32) < 0.22 * height && g.y as f32 > top + 0.61 * height)
        .collect();
    let mut start = 0;
    let mut consumed = 0;
    for trio in dots.windows(3) {
        if trio[0].x < consumed {
            continue;
        }
        let area = union(union(trio[0], trio[1]), trio[2]);
        if area.width() as f32 >= height
            || trio.iter().any(|g| (g.y - area.y) as f32 >= height * 0.06)
        {
            continue;
        }
        let Some(i) = text[start..].find("..").map(|offset| start + offset) else {
            break;
        };
        let run = text[i..].bytes().take_while(|&b| b == b'.').count();
        if run > 3 {
            break;
        }
        let (symbol, _) = ink.classify(session, area, &[21, 22])?;
        text.replace_range(i..i + run, symbol);
        start = i + symbol.len();
        consumed = area.end;
    }
    Ok(())
}

/// Only submit patches if an OCR hypothesis has an actual ambiguity.
pub fn optical_marks(lines: &[Line], result: &mut [Reading], session: &mut Session) -> Result<()> {
    for (line, reading) in lines.iter().zip(result) {
        let text = &mut reading.text;
        if text.is_empty()
            || line.crop.as_raw().len() > 12_000_000
            || !(text.starts_with(['E', 'Æ', 'Œ'])
                || text.contains(['!', '\'', '’', '‘', '"'])
                || text.contains(".."))
            || text.chars().any(|c| {
                matches!(
                    compact_script(c),
                    Script::Han | Script::Hangul | Script::Arabic | Script::Hebrew
                )
            })
        {
            continue;
        }
        let (glyphs, pixels) = project_ink(&line.crop);
        let Some(&first) = glyphs.first() else {
            continue;
        };
        let ink = Ink {
            width: line.crop.width() as usize,
            pixels: &pixels,
        };
        let top = glyphs.iter().map(|g| g.y).min().unwrap_or_default() as f32;
        let height = glyphs.iter().map(|g| g.bottom).max().unwrap_or_default() as f32 - top;
        let body = text.trim_start_matches(['«', '‹', '(', '“', '‘', '„']);
        let offset = text.len() - body.len();
        let pair = body.contains('!')
            && body.starts_with(char::is_uppercase)
            && !body.starts_with(['I', 'Í', 'Ì', 'Ï']);
        if (pair || glyphs.len() > text.chars().filter(|&c| c != ' ').count())
            && !body.starts_with(['¡', '¿'])
            && let Some(&g) = glyphs.get(text[..offset].chars().count())
            && g.height() as f32 > height * 0.56
            && (g.width() as f32) < height * 0.32
            && (pair || g.y as f32 - top > height * 0.16)
        {
            let (symbol, p) = ink.classify(session, g, &[7, 8, 9, 11, 10, 25, 12, 13, 14])?;
            if symbol == "¡" && p > 0.75 {
                text.insert(offset, '¡')
            }
        }
        if text.starts_with(['E', 'Æ', 'Œ']) && first.width() as f32 > 1.05 * first.height() as f32
        {
            let (symbol, p) = ink.classify(session, first, &[15, 16, 17])?;
            if p > 0.85 {
                text.replace_range(..text.chars().next().unwrap().len_utf8(), symbol)
            }
        }
        if text.contains(['\'', '’', '‘', '"']) {
            quotes(&ink, session, text, &glyphs, top, height)?
        }
        if text.contains("..") {
            ellipses(&ink, session, text, &glyphs, top, height)?;
            if text.matches("...").count() == 1
                && !text.contains("....")
                && super::accents::serif_ellipsis(text, ink.pixels, ink.width)
            {
                *text = text.replacen("...", "…", 1);
            }
        }
    }
    Ok(())
}

#[test]
fn patch_centering_and_blank_ink() {
    let glyph = Glyph {
        x: 0,
        end: 5,
        y: 0,
        bottom: 3,
    };
    let ink = Ink {
        width: 5,
        pixels: &[0, 0, 254, 0, 0, 0, 0, 254, 0, 0, 0, 0, 254, 0, 0],
    };
    let patch = ink.patch(glyph);
    assert_eq!(patch.len(), 576);
    assert_eq!(patch.iter().filter(|&&v| v > 0.99).count(), 15 * 22);
    assert!(
        Ink {
            width: 5,
            pixels: &[0; 15]
        }
        .patch(glyph)
        .iter()
        .all(|&x| x == 0.)
    );
}

#[test]
fn punctuation_has_a_closed_vocabulary() {
    let mut logits = [0.; 26];
    logits[1] = 1000.;
    logits[15] = 1100.;
    assert_eq!(restricted(&logits, &[0, 1, 2]).unwrap(), ("’", 1.));
    assert!(restricted(&logits[..23], &[0, 1, 2]).is_err());
}
