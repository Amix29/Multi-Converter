use super::contracts::{OcrDocumentResultV1, OcrTextBlockV1};
use unicode_bidi::{BidiClass, bidi_class};
use unicode_normalization::UnicodeNormalization;

#[path = "prose_columns.rs"]
mod prose_columns;
#[cfg(test)]
#[path = "prose_columns_tests.rs"]
mod prose_columns_tests;

const MAX_OCR_TEXT_BYTES: usize = 64 * 1024 * 1024;

pub(super) fn normalize_result(result: &mut OcrDocumentResultV1) -> Result<(), String> {
    for page in &mut result.pages {
        for block in &mut page.blocks {
            block.text = normalize_text(&block.text);
        }
        sort_rows(&mut page.blocks, &page.source);
        page.text = page
            .blocks
            .iter()
            .map(|block| block.text.as_str())
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
    }
    result.pages.sort_by_key(|page| page.page_number);
    result.text = result
        .pages
        .iter()
        .map(|page| page.text.as_str())
        .collect::<Vec<_>>()
        .join("\u{000c}");
    if result.text.len() > MAX_OCR_TEXT_BYTES {
        return Err("OCR_TEXT_LIMIT:Le texte reconnu dépasse 64 Mio.".to_string());
    }
    Ok(())
}

pub(super) fn normalize_text(value: &str) -> String {
    value
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .nfc()
        .collect::<String>()
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

// A row can include an amount, a Latin reference or several scripts. Count
// strong letters only, never digits, punctuation or direction controls.
// The worker already supplies logical text inside each block.
fn reading_direction(blocks: &[OcrTextBlockV1]) -> Option<bool> {
    let mut rtl = 0usize;
    let mut ltr = 0usize;
    for ch in blocks.iter().flat_map(|b| b.text.chars()) {
        if ch.is_alphabetic() {
            match bidi_class(ch) {
                BidiClass::R | BidiClass::AL => rtl += 1,
                BidiClass::L => ltr += 1,
                _ => {}
            }
        }
    }
    (rtl != ltr).then_some(rtl > ltr)
}

fn sort_rows(blocks: &mut [OcrTextBlockV1], source: &str) {
    if blocks.len() < 2 {
        return;
    }
    blocks.sort_by(|left, right| {
        left.bounding_box
            .y
            .total_cmp(&right.bounding_box.y)
            .then_with(|| left.bounding_box.x.total_cmp(&right.bounding_box.x))
            .then_with(|| {
                left.bounding_box
                    .height
                    .total_cmp(&right.bounding_box.height)
            })
            .then_with(|| left.bounding_box.width.total_cmp(&right.bounding_box.width))
            .then_with(|| left.text.cmp(&right.text))
    });
    let mut page_rtl = None;
    let infer_columns = prose_columns::eligible(blocks, source);
    let mut section_start = 0;
    let mut start = 0;
    while start < blocks.len() {
        // A fixed row anchor avoids the non-transitive pairwise tolerance
        // A~B, B~C, A!~C that made sorting depend on worker input order.
        let anchor_y = blocks[start].bounding_box.y;
        let anchor_height = blocks[start].bounding_box.height;
        let mut end = start + 1;
        while end < blocks.len() {
            let tolerance = anchor_height.min(blocks[end].bounding_box.height) * 0.5;
            if blocks[end].bounding_box.y - anchor_y > tolerance {
                break;
            }
            end += 1;
        }
        // Keep the entire row together when a ledger or a receipt follows
        // prose directly. A boundary inside a row would detach its amount.
        if infer_columns && prose_columns::tabular_row(&blocks[start..end]) {
            prose_columns::reorder(&mut blocks[section_start..start]);
            section_start = end;
        }
        if end == start + 1 {
            start = end;
            continue;
        }
        // Compute one direction for the entire row before comparing cells.
        // Numeric rows inherit the page direction. Neutral pages default to LTR.
        let rtl = reading_direction(&blocks[start..end]).unwrap_or_else(|| {
            *page_rtl.get_or_insert_with(|| reading_direction(blocks).unwrap_or(false))
        });
        blocks[start..end].sort_by(|left, right| {
            let x_order = left.bounding_box.x.total_cmp(&right.bounding_box.x);
            (if rtl { x_order.reverse() } else { x_order })
                .then_with(|| left.bounding_box.y.total_cmp(&right.bounding_box.y))
                .then_with(|| left.text.cmp(&right.text))
        });
        start = end;
    }
    if infer_columns {
        prose_columns::reorder(&mut blocks[section_start..]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn normalize_cells(cells: &[(&str, f64, f64)]) -> OcrDocumentResultV1 {
        let blocks = cells
            .iter()
            .map(|(text, x, y)| {
                serde_json::json!({
                    "text": text.nfd().collect::<String>(), "confidence": 1.0,
                    "boundingBox": {"x": x, "y": y, "width": 230, "height": 42}
                })
            })
            .collect::<Vec<_>>();
        let mut result = serde_json::from_value(serde_json::json!({
            "schemaVersion": 1, "jobId": "row-direction", "text": "", "warnings": [],
            "pages": [{"pageNumber":1,"source":"ocr","width":1080,"height":600,
                "text":"", "blocks":blocks,"warnings":[]}]
        }))
        .unwrap();
        normalize_result(&mut result).unwrap();
        result
    }

    #[test]
    fn multilingual_references_preserve_logical_cells_and_text() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/ocr/world/text");
        let mut checked = 0;
        for file in std::fs::read_dir(root).unwrap() {
            let path = file.unwrap().path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let language = path.file_stem().unwrap().to_str().unwrap();
            let rtl = matches!(language, "ar" | "he" | "fa" | "ur");
            let cases: std::collections::BTreeMap<String, Vec<String>> =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            assert_eq!(cases.len(), 8);
            for (scene, lines) in cases {
                let receipt = scene == "receipt";
                let mut cells = lines
                    .iter()
                    .enumerate()
                    .map(|(i, text)| {
                        let right = receipt && ((i % 2 == 1) != rtl);
                        let row = if receipt { i / 2 } else { i };
                        (
                            text.as_str(),
                            if right { 660.0 } else { 62.0 },
                            55.0 + row as f64 * 105.0 + if right { 4.0 } else { 0.0 },
                        )
                    })
                    .collect::<Vec<_>>();
                for _ in 0..2 {
                    cells.reverse();
                    let result = normalize_cells(&cells);
                    let page = &result.pages[0];
                    assert_eq!(result.text, lines.join("\n"), "{language}-{scene}");
                    assert_eq!(result.text, page.text);
                    assert!(page.blocks.iter().map(|b| &b.text).eq(lines.iter()));
                }
                checked += 1;
            }
        }
        assert_eq!(checked, 288);
    }

    #[test]
    fn mixed_rows_use_local_direction_and_keep_numbers_and_codes_intact() {
        let mut cells = [
            ("مجموع الفاتورة", 680.0, 60.0),
            ("INV-42", 350.0, 56.0),
            ("١٢٫٥٠", 40.0, 63.0),
            ("Tax", 40.0, 120.0),
            ("42.75", 680.0, 118.0),
            ("₪ 120", 680.0, 183.0),
            ("١٢:٣٠", 40.0, 180.0),
        ];
        for _ in 0..cells.len() {
            cells.rotate_left(1);
            assert_eq!(
                normalize_cells(&cells).text,
                "مجموع الفاتورة\nINV-42\n١٢٫٥٠\nTax\n42.75\n₪ 120\n١٢:٣٠"
            );
        }
        let numbers = [("٢٢", 640.0, 31.0), ("10", 50.0, 30.0)];
        assert_eq!(normalize_cells(&numbers).text, "10\n٢٢");
    }

    #[test]
    fn text_is_nfc_with_lf_and_no_trailing_spaces() {
        assert_eq!(normalize_text("Cafe\u{301}  \r\nSuite \r"), "Café\nSuite");
    }

    // Test the application's post-processing independently of recognition.
    // The worker can emit cells out of order or a few pixels above their label.
    #[test]
    fn quality_references_keep_interior_spaces_and_row_order() {
        let root =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/ocr/quality");
        for language in [
            "fr", "en", "es", "de", "pt", "it", "ar", "ru", "ja", "zh-CN",
        ] {
            let data = std::fs::read(root.join(format!("{language}.json"))).unwrap();
            let cases: std::collections::BTreeMap<String, Vec<Vec<String>>> =
                serde_json::from_slice(&data).unwrap();
            assert_eq!(cases.len(), 5);
            for (category, documents) in cases {
                assert_eq!(documents.len(), 5);
                for (index, lines) in documents.iter().enumerate() {
                    let mut blocks = Vec::new();
                    for (i, text) in lines.iter().enumerate().rev() {
                        let cell = category == "structured" && i > 0;
                        let right = cell && (i.is_multiple_of(2) != (language == "ar"));
                        let row = if cell { i.div_ceil(2) } else { i };
                        blocks.push(serde_json::json!({
                            "text": text.nfd().collect::<String>(), "confidence": 1.0,
                            "boundingBox": {
                                "x": if right { 650 } else { 60 },
                                "y": 45 + row * 100 - if right { 4 } else { 0 },
                                "width": 350, "height": 48
                            }
                        }));
                    }
                    let id = format!("{language}-{category}-{index}");
                    let mut result = serde_json::from_value(serde_json::json!({
                        "schemaVersion": 1, "jobId": id, "text": "", "warnings": [],
                        "pages": [{ "pageNumber": 1, "source": "ocr", "width": 1080,
                            "height": 550, "text": "", "blocks": blocks, "warnings": [] }]
                    }))
                    .unwrap();
                    normalize_result(&mut result).unwrap();
                    let page = &result.pages[0];
                    assert_eq!(result.text, lines.join("\n"), "{id}");
                    assert_eq!(page.text, result.text, "{id}");
                    assert_eq!(page.blocks.len(), lines.len(), "{id}");
                    for (block, expected) in page.blocks.iter().zip(lines) {
                        assert_eq!(&block.text, expected, "{id}");
                    }
                }
            }
        }
    }

    #[test]
    fn close_rows_have_the_same_order_for_every_worker_permutation() {
        let templates = [("A", 30.0, 0.0), ("B", 20.0, 4.0), ("C", 10.0, 8.0)];
        for order in [
            [0, 1, 2],
            [0, 2, 1],
            [1, 0, 2],
            [1, 2, 0],
            [2, 0, 1],
            [2, 1, 0],
        ] {
            let blocks = order.map(|index| {
                let (text, x, y) = templates[index];
                serde_json::json!({
                    "text": text, "confidence": 1.0,
                    "boundingBox": { "x": x, "y": y, "width": 8.0, "height": 10.0 }
                })
            });
            let mut result = serde_json::from_value(serde_json::json!({
                "schemaVersion": 1, "jobId": "row-order-regression", "text": "", "warnings": [],
                "pages": [{ "pageNumber": 1, "source": "ocr", "width": 100, "height": 100,
                    "text": "", "blocks": blocks, "warnings": [] }]
            }))
            .unwrap();
            normalize_result(&mut result).unwrap();
            assert_eq!(result.text, "B\nA\nC", "worker permutation {order:?}");
            assert_eq!(result.pages[0].blocks.len(), 3);
        }
    }
}
