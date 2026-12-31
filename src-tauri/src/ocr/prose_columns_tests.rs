use super::super::contracts::{OcrBoundingBoxV1, OcrTextBlockV1};
use super::sort_rows;

fn column_cell(text: &str, x: f64, y: f64, width: f64) -> OcrTextBlockV1 {
    OcrTextBlockV1 {
        text: text.to_string(),
        native_pdf: false,
        confidence: 0.75,
        bounding_box: OcrBoundingBoxV1 {
            x,
            y,
            width,
            height: 22.0,
        },
    }
}

#[test]
fn wrapped_paragraphs_follow_columns_between_spanning_lines() {
    let left = [
        "After the thunderstorm",
        "a small stream flowed",
        "past the upper bridge.",
        "The water rose again.",
    ];
    let right = [
        "Near the lower bridge",
        "several hikers waited",
        "under a stone arch.",
        "The sun finally rose.",
        "A dry path opened.",
    ];
    let mut blocks = vec![
        column_cell("Field report", 50.0, 10.0, 850.0),
        column_cell("End of report", 50.0, 315.0, 850.0),
    ];
    for (i, s) in left.iter().enumerate() {
        blocks.push(column_cell(s, 55.0, 65.0 + 39.0 * i as f64, 280.0));
    }
    for (i, s) in right.iter().enumerate() {
        // Stagger the baselines and vary column widths.
        blocks.push(column_cell(s, 435.0, 80.0 + 40.0 * i as f64, 450.0));
    }
    let expected = ["Field report"]
        .into_iter()
        .chain(left)
        .chain(right)
        .chain(["End of report"])
        .collect::<Vec<_>>();
    for turn in 0..blocks.len() {
        let mut probe = blocks.clone();
        probe.rotate_right(turn);
        if turn % 2 == 0 {
            probe.reverse();
        }
        for block in &mut probe {
            let area = &mut block.bounding_box;
            let scale = if turn % 2 == 0 { 0.35 } else { 2.5 };
            area.x *= scale;
            area.y *= scale;
            area.width *= scale;
            area.height *= scale;
        }
        for _ in 0..2 {
            sort_rows(&mut probe, "ocr");
            assert_eq!(
                probe.iter().map(|b| b.text.as_str()).collect::<Vec<_>>(),
                expected
            );
        }
    }
}

#[test]
fn wrapped_rtl_prose_starts_at_the_right_column() {
    let right = [
        "عاد المسافر إلى البيت",
        "بعد رحلة طويلة عبر",
        "السهل عند الغروب.",
        "كانت السماء صافية.",
    ];
    let left = [
        "أخرج من الحقيبة كتابا",
        "وضعه قرب النافذة",
        "ثم أعد كوب الشاي.",
        "كان المساء هادئا.",
    ];
    let mut blocks = Vec::new();
    for i in 0..right.len() {
        blocks.push(column_cell(left[i], 20.0, 25.0 + 38.0 * i as f64, 310.0));
        blocks.push(column_cell(right[i], 400.0, 24.0 + 38.0 * i as f64, 320.0));
    }
    sort_rows(&mut blocks, "ocr");
    assert_eq!(
        blocks.iter().map(|b| b.text.as_str()).collect::<Vec<_>>(),
        [right, left].concat()
    );
}

#[test]
fn aligned_table_cells_keep_row_order_even_for_long_descriptions() {
    for second in ["125.35", "Mountain equipment", "The stock was checked."] {
        let mut blocks = Vec::new();
        for i in 0..14 {
            blocks.push(column_cell(
                &format!("Parcel delivery number {i}"),
                40.0,
                35.0 * i as f64,
                305.0,
            ));
            blocks.push(column_cell(second, 480.0, 35.0 * i as f64 + 2.0, 280.0));
        }
        let original = serde_json::to_value(&blocks).unwrap();
        blocks.reverse();
        sort_rows(&mut blocks, "ocr");
        assert_eq!(serde_json::to_value(blocks).unwrap(), original);
    }
}

#[test]
fn tabular_amounts_immediately_below_columns_stay_with_labels() {
    let rows = [
        ("Annual rental repairs", "Most staff members"),
        ("continued through", "were able to use"),
        ("early spring.", "the main building."),
        ("Funds remain available.", "Repairs are complete."),
        ("Rental income", "12,506.00 EUR"),
        ("Repairs", "3,101.90"),
    ];
    let mut blocks = Vec::new();
    for (i, (left, right)) in rows.iter().enumerate() {
        blocks.push(column_cell(left, 20.0, 40.0 + 38.0 * i as f64, 310.0));
        blocks.push(column_cell(right, 420.0, 41.0 + 38.0 * i as f64, 310.0));
    }
    let mut expected = Vec::new();
    expected.extend(rows[..4].iter().map(|(l, _)| *l));
    expected.extend(rows[..4].iter().map(|(_, r)| *r));
    expected.extend(rows[4..].iter().flat_map(|(l, r)| [*l, *r]));
    blocks.reverse();
    sort_rows(&mut blocks, "ocr");
    assert_eq!(
        blocks.iter().map(|b| b.text.as_str()).collect::<Vec<_>>(),
        expected
    );
}

#[test]
fn three_cell_inventory_and_touching_runs_stay_in_rows() {
    for xs in [&[20.0, 220.0][..], &[20.0, 340.0, 660.0][..]] {
        let mut blocks = Vec::new();
        for i in 0..6 {
            for x in xs {
                blocks.push(column_cell(
                    if i % 2 == 0 {
                        "Multiple words here"
                    } else {
                        "wrapped over lines."
                    },
                    *x,
                    36.0 * i as f64,
                    195.0,
                ));
            }
        }
        let original = serde_json::to_value(&blocks).unwrap();
        blocks.reverse();
        sort_rows(&mut blocks, "ocr");
        assert_eq!(serde_json::to_value(blocks).unwrap(), original);
    }
}

#[test]
fn native_and_mixed_pages_keep_the_existing_row_order() {
    let rows = [
        ("The river crossing", "Evening trains leave"),
        ("was closed because", "from the station"),
        ("of heavy rainfall.", "near the square."),
        ("No one was injured.", "The line is open."),
    ];
    let mut original = Vec::new();
    for (i, (left, right)) in rows.iter().enumerate() {
        original.push(column_cell(left, 20.0, 40.0 + 38.0 * i as f64, 310.0));
        original.push(column_cell(right, 420.0, 41.0 + 38.0 * i as f64, 310.0));
    }
    for (source, mixed) in [("native", false), ("native-fallback", false), ("ocr", true)] {
        let mut blocks = original.clone();
        blocks[3].native_pdf = mixed;
        blocks.reverse();
        sort_rows(&mut blocks, source);
        assert_eq!(
            serde_json::to_value(&blocks).unwrap(),
            serde_json::to_value(&original).unwrap()
        );
        assert_eq!(blocks[3].native_pdf, mixed);
    }
    sort_rows(&mut original, "ocr");
    assert_eq!(original[1].text, rows[1].0);
}
