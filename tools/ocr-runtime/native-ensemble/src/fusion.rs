//! Score scripts across a page, then reconcile each *individual* line.
//! Only observed readings and local ink are available here. The caller owns
//! the geometry, reading order, duplicate detection and line grouping.

use crate::{Line, Reading};
use std::collections::BTreeMap;
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};
use unicode_script::{Script, UnicodeScript};

mod accents;
mod bengali;
mod cjk_marks;
mod currency;
mod east;
mod gujarati;
mod latin;
pub use latin::corroborate;
mod marks;
pub use marks::optical_marks;
mod optical;
pub use optical::hook_candidate;
mod rtl;
mod scripts;
mod shapes;
#[cfg(test)]
mod tests;
mod tones;

type Row = BTreeMap<String, Reading>;

fn quality(x: &Reading) -> f32 {
    if x.confidence.is_finite() {
        x.confidence.clamp(0., 1.)
    } else {
        0.
    }
}

fn compact_script(c: char) -> Script {
    match c.script() {
        Script::Hiragana | Script::Katakana => Script::Han,
        script => script,
    }
}

fn fallback(row: &Row) -> Reading {
    row.iter()
        .filter(|(k, r)| {
            !k.starts_with("route-") && !r.text.trim().is_empty() && quality(r) >= 0.35
        })
        .max_by(|(_, a), (_, b)| quality(a).total_cmp(&quality(b)))
        .map_or_else(
            || Reading {
                text: String::new(),
                confidence: 0.,
            },
            |(k, r)| decode(k, r),
        )
}

fn decode(name: &str, item: &Reading) -> Reading {
    let source = item.text.trim();
    let text = match name {
        "pg" | "pg-pad" | "pg-tight" | "pg-wide" | "rtl" | "arabic" | "waraqa" => {
            rtl::ordered(source, name)
        }
        _ => source.nfc().collect(),
    };
    Reading {
        text,
        confidence: quality(item),
    }
}

fn best(row: &Row, keys: &[&str]) -> Reading {
    for k in keys {
        if let Some(item) = row.get(*k).filter(|r| !r.text.trim().is_empty()) {
            return decode(k, item);
        }
    }
    fallback(row)
}

/// Select script-specific readers without first allocating decoded lines.
pub fn page_script(rows: &[Row]) -> Script {
    scripts::Page::infer(rows).script
}

/// One reading per row, retaining empty rows until the layout stage.
pub fn fuse(lines: &[Line], rows: &[Row]) -> Vec<Reading> {
    use Script::*;
    let page = scripts::Page::infer(rows);
    let mut result = Vec::with_capacity(rows.len());
    let mut rtl_gaps = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        let local = page.local(row);
        let mut r = match local {
            Latin => latin::select(row, &page),
            Hebrew => best(row, &["pg", "rtl"]),
            Arabic => rtl::select(row, &page),
            Han => best(row, &["small", "pg"]),
            Hangul => best(row, &["korean", "small", "pg"]),
            Cyrillic | Greek => scripts::codes(row, &page),
            _ => scripts::regional(row, local),
        };
        if let Some(line) = lines.get(i) {
            if local == Gujarati {
                gujarati::revise(&line.crop, &mut r.text);
            } else if local == Bengali {
                bengali::revise(&line.crop, &mut r.text);
            } else if local == Arabic {
                rtl::resolve_dot(&line.crop, &mut r, row);
                if let Some(g) = rtl::spacing(&line.crop, &r, row) {
                    rtl_gaps.push((i, g));
                }
            } else {
                optical::apply(&line.crop, &mut r, row, local, page.underdots);
            }
        }
        result.push(r);
    }
    if page.script == Arabic {
        rtl::restore_finals(&mut result);
    }
    rtl::restore_gaps(&mut result, &rtl_gaps);
    if page.script == Han {
        east::shared_gaps(lines, &mut result);
    }
    currency::restore(lines, &mut result);
    result
}
