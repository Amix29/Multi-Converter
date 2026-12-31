use super::super::contracts::{OcrBoundingBoxV1, OcrTextBlockV1};
use super::reading_direction;

pub(super) fn eligible(blocks: &[OcrTextBlockV1], source: &str) -> bool {
    // Native extraction and merged PDF pages carry their own text grouping.
    source == "ocr" && blocks.len() >= 2 * MIN_COLUMN_LINES && !blocks.iter().any(|b| b.native_pdf)
}

pub(super) fn tabular_row(row: &[OcrTextBlockV1]) -> bool {
    row.len() > 2
        || row.iter().any(|b| {
            // Allow a short currency or unit code alongside the digits.
            b.text.chars().any(char::is_numeric)
                && b.text.chars().filter(|c| c.is_alphabetic()).take(4).count() < 4
        })
}

// Keep the row order by default. A vertical gutter alone could just as well
// separate cells in a price list. Require a continuous paragraph on each side.
const MIN_COLUMN_LINES: usize = 4;

pub(super) fn reorder(blocks: &mut [OcrTextBlockV1]) {
    if blocks.len() < 2 * MIN_COLUMN_LINES {
        return;
    }
    let mut boxes = blocks.iter().map(|b| &b.bounding_box).collect::<Vec<_>>();
    if boxes.iter().any(|b| {
        !(b.x.is_finite()
            && b.y.is_finite()
            && (b.x + b.width).is_finite()
            && b.width > 0.0
            && b.height.is_finite()
            && b.height > 0.0)
    }) {
        return;
    }
    let pivot = boxes.len() / 2;
    let height = boxes
        .select_nth_unstable_by(pivot, |a, b| a.height.total_cmp(&b.height))
        .1
        .height;
    let x_min = boxes.iter().map(|b| b.x).fold(f64::INFINITY, f64::min);
    let x_max = boxes
        .iter()
        .map(|b| b.x + b.width)
        .fold(f64::NEG_INFINITY, f64::max);
    let span = x_max - x_min;
    // Exclude large headings and full-width lines from the gutter search.
    // They will split the page into independent sections below.
    let body = |b: &OcrBoundingBoxV1| b.height < 1.5 * height && b.width < 0.65 * span;
    boxes.retain(|b| body(b));
    boxes.sort_unstable_by(|a, b| a.x.total_cmp(&b.x));
    let mut edge = x_min;
    let mut best = 0.0;
    let mut split = 0.0;
    for b in boxes {
        let gap = b.x - edge;
        if gap > best && edge - x_min >= span * 0.2 && x_max - b.x >= span * 0.2 {
            best = gap;
            split = edge + gap / 2.0;
        }
        edge = edge.max(b.x + b.width);
    }
    if best < height {
        return;
    }
    for section in blocks.split_mut(|b| !body(&b.bounding_box)) {
        if section.len() < 2 * MIN_COLUMN_LINES {
            continue;
        }
        let right = |b: &OcrTextBlockV1| b.bounding_box.x >= split;
        let left_run = prose_run(section.iter().filter(|b| !right(b)));
        let right_run = prose_run(section.iter().filter(|b| right(b)));
        if let (Some((a, b)), Some((c, d))) = (left_run, right_run) {
            // Both columns must occupy much of the same vertical interval.
            if b.min(d) - a.max(c) >= 0.5 * (b - a).max(d - c) {
                let rtl = reading_direction(section).unwrap_or(false);
                // Stable partition preserves existing row order inside each column.
                section.sort_by_key(|b| right(b) != rtl);
            }
        }
    }
}

fn prose_run<'a>(mut lines: impl Iterator<Item = &'a OcrTextBlockV1>) -> Option<(f64, f64)> {
    let first = lines.next()?;
    let mut prev = first;
    let mut count = 0;
    let mut substantial = 0;
    let mut wrapped = 0;
    let mut sentence_end = false;
    for line in std::iter::once(first).chain(lines) {
        let area = &line.bounding_box;
        if count > 0 {
            let before = &prev.bounding_box;
            let advance = area.y - before.y;
            if advance < 0.65 * before.height || advance > 3.5 * before.height {
                return None;
            }
            // Lexical continuation across the baseline is stronger evidence
            // than matched left edges. Uncased scripts can also wrap.
            if prev.text.ends_with(|c: char| {
                c.is_alphabetic() || matches!(c, ',' | '-' | '،' | '，' | '、')
            }) && line
                .text
                .starts_with(|c: char| c.is_alphabetic() && !c.is_uppercase())
            {
                wrapped += 1;
            }
        }
        count += 1;
        if area.width >= 6.0 * area.height
            && line
                .text
                .chars()
                .filter(|c| c.is_alphabetic())
                .take(6)
                .count()
                >= 6
        {
            substantial += 1;
        }
        sentence_end |= line
            .text
            .ends_with(['.', '!', '?', '。', '！', '？', '؟', '۔', '।', '…']);
        prev = line;
    }
    (count >= MIN_COLUMN_LINES && substantial * 3 >= 2 * count && wrapped >= 2 && sentence_end)
        .then_some((
            first.bounding_box.y,
            prev.bounding_box.y + prev.bounding_box.height,
        ))
}
