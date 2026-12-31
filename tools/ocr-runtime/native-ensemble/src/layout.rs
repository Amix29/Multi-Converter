use crate::{Line, Reading, route::rect};
use serde::Serialize;
use unicode_bidi::{BidiClass, bidi_class};
use unicode_normalization::char::is_combining_mark;

#[derive(Clone, Debug, Serialize)]
pub struct Block {
    pub text: String,
    pub confidence: f32,
    #[serde(rename = "boundingBox")]
    pub bbox: Bounds,
}
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Bounds {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}
fn rtl(text: &str) -> bool {
    let (mut left, mut right) = (0, 0);
    for c in text.chars() {
        match bidi_class(c) {
            BidiClass::L => left += 1,
            BidiClass::R | BidiClass::AL => right += 1,
            _ => (),
        }
    }
    right > left
}

pub fn group(lines: &[Line], readings: Vec<Reading>, width: u32, height: u32) -> Vec<Block> {
    let mut boxes = Vec::new();
    for (line, reading) in lines.iter().zip(readings) {
        let s = reading.text.trim();
        let mut chars = s.chars();
        let Some(first) = chars.next() else {
            continue;
        };
        if chars.next().is_none() && (is_combining_mark(first) || reading.confidence < 0.55) {
            continue;
        }
        let [l, t, r, b] = rect(line);
        let (x, y) = (l.max(0.), t.max(0.));
        let w = r.min(width as f32) - x;
        let h = b.min(height as f32) - y;
        if w <= 0. || h <= 0. {
            continue;
        }
        boxes.push(Block {
            text: s.to_string(),
            confidence: reading.confidence.clamp(0., 1.),
            bbox: Bounds {
                x,
                y,
                width: w,
                height: h,
            },
        });
    }
    // Tiny duplicates inside the span of a much larger line are often
    // detached components of a diacritic or an upper vowel.
    let areas: Vec<Bounds> = boxes.iter().map(|b| b.bbox).collect();
    boxes.retain(|b| {
        let p = b.bbox;
        !areas.iter().any(|a| {
            p.height < 0.52 * a.height
                && p.width < a.width * 0.3
                && b.text.chars().count() <= 2
                && p.x >= a.x
                && p.x + p.width <= a.x + a.width
                && p.y >= a.y - 1.35 * p.height
                && p.y + p.height <= a.y + a.height + 1.35 * p.height
        })
    });
    let mut output = Vec::with_capacity(boxes.len());
    let mut row = Vec::new();
    let (mut y, mut h) = (0f32, 0f32);
    for block in boxes {
        let b = block.bbox;
        let mid = b.y + b.height * 0.5;
        if !row.is_empty() && (mid - y).abs() > 0.4 * b.height.min(h) {
            flush(&mut row, h, &mut output);
        }
        if row.is_empty() {
            y = mid;
            h = b.height;
        }
        row.push(block);
    }
    flush(&mut row, h, &mut output);
    output
}

fn flush(row: &mut Vec<Block>, h: f32, out: &mut Vec<Block>) {
    if row.is_empty() {
        return;
    }
    row.sort_by(|a, b| a.bbox.x.total_cmp(&b.bbox.x));
    let right_to_left = rtl(&row.iter().map(|b| b.text.as_str()).collect::<String>());
    let start = out.len();
    for block in row.drain(..) {
        let b = block.bbox;
        if out.len() > start
            && let Some(prev) = out.last_mut()
        {
            let a = prev.bbox;
            let gap = (b.x - a.x - a.width) / h;
            if gap > -0.68 && gap < 1.35 {
                if right_to_left {
                    prev.text = format!("{} {}", block.text, prev.text);
                } else {
                    join_adjacent(&mut prev.text, &block.text, gap);
                }
                let top = b.y.min(a.y);
                prev.bbox = Bounds {
                    x: a.x,
                    y: top,
                    width: (b.x + b.width - a.x).max(a.width),
                    height: (a.y + a.height).max(b.y + b.height) - top,
                };
                prev.confidence = prev.confidence.min(block.confidence);
                continue;
            }
        }
        out.push(block);
    }
    if right_to_left {
        out[start..].reverse();
    }
}

fn join_adjacent(left: &mut String, mut right: &str, gap: f32) {
    // If two crops overlap, an isolated glyph at their boundary can be
    // present in both. Never collapse a complete repeated word or number.
    if gap < -0.24
        && left.chars().count() > 2
        && right.chars().count() > 2
        && let Some(ch) = right.chars().next()
        && ch.is_alphabetic()
        && left.ends_with(ch)
    {
        if left[..left.len() - ch.len_utf8()].ends_with(' ') {
            left.truncate(left.len() - ch.len_utf8() - 1);
        } else if let Some(t) = right[ch.len_utf8()..].strip_prefix(' ') {
            right = t;
        }
    }
    // Detection already leaves a small text-height-dependent inset on
    // each side. A visible gap between padded regions represents a wide space.
    left.push_str(if gap > 0.24 { "  " } else { " " });
    left.push_str(right);
}

#[cfg(test)]
mod tests {
    use super::*;
    fn box_at(x: f32, y: f32, w: f32, h: f32) -> Line {
        Line {
            crop: image::RgbImage::new(1, 1),
            points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
        }
    }
    fn text(s: &str) -> Reading {
        Reading {
            text: s.into(),
            confidence: 0.98,
        }
    }
    #[test]
    fn keeps_columns_and_merges_only_neighbors() {
        let lines = [
            box_at(4., 0., 60., 30.),
            box_at(73., 0., 40., 30.),
            box_at(260., 0., 40., 30.),
        ];
        let r = group(&lines, vec![text("Hall"), text("7"), text("12")], 320, 100);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].text, "Hall  7");
        assert_eq!(r[0].bbox.width, 109.);
    }
    #[test]
    fn rtl_order_and_detached_component() {
        let lines = [
            box_at(14., 6., 5., 8.),
            box_at(10., 10., 70., 36.),
            box_at(78., 10., 80., 36.),
        ];
        let r = group(
            &lines,
            vec![text("1"), text("النور"), text("صباح")],
            190,
            90,
        );
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].text, "صباح النور");
    }
    #[test]
    fn keep_subtitle_under_large_heading() {
        let lines = [box_at(4., 1., 400., 120.), box_at(10., 130., 330., 48.)];
        let r = group(
            &lines,
            vec![text("Heading"), text("Smaller subtitle")],
            500,
            200,
        );
        assert_eq!(r.len(), 2);
    }
    #[test]
    fn removes_single_repeated_edge_letter_only_at_overlap() {
        for (lhs, rhs, gap, expected) in [
            ("के स", "साथ", -0.36, "के साथ"),
            ("ABC", "C D", -0.4, "ABC D"),
            ("box 1", "1 day", -0.4, "box 1 1 day"),
            ("A B", "B C", 0.0, "A B B C"),
            ("abc", "abc", -0.42, "abc abc"),
        ] {
            let mut s = lhs.to_string();
            join_adjacent(&mut s, rhs, gap);
            assert_eq!(s, expected);
        }
    }
}
