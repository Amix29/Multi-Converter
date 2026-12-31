//! Combine PDFium's authoritative strings with ink that only exists in images.
use super::contracts::{OcrBoundingBoxV1, OcrPageResultV1, OcrTextBlockV1};
use super::normalize::normalize_text;
use super::pdf_layout::Layout;
use super::supervisor::ensure_not_canceled;
use std::path::Path;
use std::sync::atomic::AtomicBool;

pub(super) fn inspect(
    path: &Path,
    usable: impl ExactSizeIterator<Item = bool> + Clone,
    canceled: &AtomicBool,
) -> Result<Vec<Option<Layout>>, String> {
    let count = usable.len();
    let mut plans = Vec::with_capacity(count);
    if usable.clone().any(|v| v) {
        let doc = lopdf::Document::load(path).map_err(|e| format!("OCR_PDF_INSPECT:{e}"))?;
        let ids = doc.get_pages();
        if ids.len() != count {
            return Err("OCR_PDF_INSPECT:Nombre de pages incohérent.".into());
        }
        for ((_, id), native) in ids.into_iter().zip(usable) {
            ensure_not_canceled(canceled)?;
            plans.push(if native { Layout::read(&doc, id) } else { None });
        }
    } else {
        plans.resize_with(count, || None);
    }
    Ok(plans)
}

// Keep the full coordinate plane and the original rendering. White pixels
// outside the union of the image rectangles prevent titles being read twice.
pub(super) fn mask(input: &Path, output: &Path, layout: &Layout) -> Result<(), String> {
    let mut image = image::open(input)
        .map_err(|e| format!("OCR_IMAGE_CORRUPT:{e}"))?
        .into_rgb8();
    let (w, h) = (f64::from(image.width()), f64::from(image.height()));
    let bounds = layout
        .images
        .iter()
        .map(|[l, t, r, b]| {
            (
                (l * w).floor().clamp(0., w) as usize,
                (t * h).floor().clamp(0., h) as usize,
                (r * w).ceil().clamp(0., w) as usize,
                (b * h).ceil().clamp(0., h) as usize,
            )
        })
        .collect::<Vec<_>>();
    let mut ranges = Vec::with_capacity(bounds.len());
    for (y, row) in image.as_mut().chunks_exact_mut(3 * w as usize).enumerate() {
        ranges.clear();
        for &(left, top, right, bottom) in &bounds {
            if y >= top && y < bottom {
                ranges.push((left, right));
            }
        }
        ranges.sort_unstable();
        let mut cursor = 0;
        for &(left, right) in &ranges {
            if left > cursor {
                row[3 * cursor..3 * left].fill(255);
            }
            cursor = cursor.max(right);
        }
        row[3 * cursor..].fill(255);
    }
    image
        .save(output)
        .map_err(|e| format!("OCR_IMAGE_NORMALIZE:{e}"))
}

fn native_lines(text: &str, layout: &Layout, width: f64, height: f64) -> Vec<OcrTextBlockV1> {
    let lines = text.lines().collect::<Vec<_>>();
    let aligned = lines.len() == layout.baselines.len();
    // Never invent a subdivision of PDFium text when multiple drawing
    // operators encode just one word or several lines share a baseline.
    // A superscript or a formula can add extra text positions farther down
    // the page. A single isolated heading above the entire figure is still
    // unambiguous. Keep the remaining PDFium lines together as one block.
    let strings = if aligned {
        lines
    } else if let Some((heading, rest)) = text.split_once('\n')
        && let [first, tail @ ..] = layout.baselines.as_slice()
        && !tail.is_empty()
        && !layout.images.is_empty()
        && layout
            .images
            .iter()
            .all(|rect| first[1] < rect[1] && tail.iter().all(|b| b[1] - b[2] * 0.5 > rect[3]))
    {
        vec![heading, rest]
    } else {
        vec![text]
    };
    strings
        .into_iter()
        .enumerate()
        .map(|(i, s)| {
            let [x, y, h] = layout.baselines.get(i).copied().unwrap_or([0., 0., 0.02]);
            OcrTextBlockV1 {
                native_pdf: true,
                text: s.into(),
                confidence: 1.,
                bounding_box: OcrBoundingBoxV1 {
                    x: x * width,
                    y: (y - 0.85 * h).max(0.) * height,
                    // A baseline gives the starting point, not the width of the page.
                    // A short label on the left must not suppress a separate scan on the right.
                    width: (h * height * s.chars().count().max(1) as f64).min((1. - x) * width),
                    height: h * height,
                },
            }
        })
        .collect()
}

// Rectification can expand the masked scan to fill the whole worker image.
// Its first and last lines must remain inside the original PDF region. A
// single affine correction preserves the relative spacing of adjacent rows.
fn confine_scan(page: &mut OcrPageResultV1, layout: &Layout) {
    let [[left, top, right, bottom]] = layout.images.as_slice() else {
        return;
    };
    if page.blocks.is_empty() {
        return;
    }
    let (w, h) = (f64::from(page.width), f64::from(page.height));
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0_f64, 0_f64);
    for block in &page.blocks {
        let b = &block.bounding_box;
        x0 = x0.min(b.x);
        y0 = y0.min(b.y);
        x1 = x1.max(b.x + b.width);
        y1 = y1.max(b.y + b.height);
    }
    let axis = |min: f64, max: f64, lo: f64, hi: f64| {
        let start = min.max(lo);
        let end = max.min(hi);
        if end <= start || max <= min {
            (lo, (hi - lo) / (max - min).max(1.))
        } else {
            (start, (end - start) / (max - min))
        }
    };
    let (x, sx) = axis(x0, x1, left * w, right * w);
    let (y, sy) = axis(y0, y1, top * h, bottom * h);
    for block in &mut page.blocks {
        let b = &mut block.bounding_box;
        b.x = x + (b.x - x0) * sx;
        b.y = y + (b.y - y0) * sy;
        b.width *= sx;
        b.height *= sy;
    }
}

// A detector can mistake several scattered thumbnails for one large word.
// Only reject weak guesses centered in the masked background when no tile
// is even half a line high. A continuous or tiled scan retains its text.
fn spans_separate_images(block: &OcrTextBlockV1, regions: &[[f64; 4]], w: f64, h: f64) -> bool {
    if regions.len() < 3 || block.confidence >= 0.9 {
        return false;
    }
    let b = &block.bounding_box;
    let (x, y, bw, bh) = (b.x / w, b.y / h, b.width / w, b.height / h);
    let (cx, cy) = (x + bw / 2., y + bh / 2.);
    let mut hits = 0;
    let mut area = 0.;
    for &[l, t, r, bottom] in regions {
        let dx = (x + bw).min(r) - x.max(l);
        let dy = (y + bh).min(bottom) - y.max(t);
        if dx <= 0. || dy <= 0. {
            continue;
        }
        if bottom - t >= bh / 2. || ((l..=r).contains(&cx) && (t..=bottom).contains(&cy)) {
            return false;
        }
        area += dx * dy;
        hits += 1;
    }
    hits >= 3 && area < bw * bh * 0.5
}

pub(super) fn merge(page: &mut OcrPageResultV1, text: &str, layout: Layout) {
    confine_scan(page, &layout);
    let text = normalize_text(text);
    let native = native_lines(
        &text,
        &layout,
        f64::from(page.width),
        f64::from(page.height),
    );
    let positioned = !layout.baselines.is_empty();
    let (w, h) = (f64::from(page.width), f64::from(page.height));
    page.blocks.retain(|block| {
        if spans_separate_images(block, &layout.images, w, h) {
            return false;
        }
        let b = &block.bounding_box;
        let middle = b.y + b.height * 0.5;
        let recognized = normalize_text(&block.text);
        // A searchable scan can use a slightly displaced invisible text
        // overlay. Keep repeated captions at genuinely different positions.
        !positioned
            || !native.iter().any(|line| {
                let n = &line.bounding_box;
                let dy = (middle - n.y - n.height * 0.5).abs();
                let overlaps = b.x + b.width > n.x && b.x < n.x + n.width;
                let same_text = line.text.lines().any(|s| s == recognized);
                overlaps
                    && (dy < n.height.min(b.height) * 0.55
                        || (same_text && dy < n.height.max(b.height) * 1.5))
            })
    });
    if page.blocks.is_empty() {
        page.source = "native".into();
    }
    page.blocks.extend(native);
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{Document, Stream, dictionary};
    fn page() -> OcrPageResultV1 {
        serde_json::from_value(serde_json::json!({"pageNumber":1,"width":200,"height":200,
        "text":"","source":"ocr","warnings":[],"blocks":[
            {"text":"Scan","confidence":0.97,"boundingBox":{"x":10,"y":88,"width":125,"height":12}}
        ]}))
        .unwrap()
    }
    fn layout(y: u32) -> Layout {
        from_commands(&format!(
            "q 200 0 0 60 0 70 cm /Photo Do Q BT /F 12 Tf 10 {y} Td (Selectable heading) Tj ET"
        ))
        .unwrap()
    }
    fn from_commands(commands: &str) -> Option<Layout> {
        let mut doc = Document::new();
        let image = doc.add_object(Stream::new(dictionary! {"Subtype"=>"Image"}, Vec::new()));
        let content = doc.add_object(Stream::new(dictionary! {}, commands.as_bytes().to_vec()));
        let id = doc.add_object(dictionary! {
            "MediaBox"=>vec![0.into(),0.into(),200.into(),200.into()],
            "Contents"=>content,"Resources"=>dictionary!{"XObject"=>dictionary!{"Photo"=>image}}
        });
        Layout::read(&doc, id)
    }

    #[test]
    fn searchable_scan_is_not_read_twice_but_a_watermark_is_insufficient() {
        let scan = "q 200 0 0 200 0 0 cm /Photo Do Q";
        let overlay =
            "BT /F 12 Tf 3 Tr 10 180 Td (Header) Tj 0 -80 Td (Middle) Tj 0 -75 Td (Footer) Tj ET";
        assert!(from_commands(&format!("{scan} {overlay}")).is_none());
        let mark = "BT /F 12 Tf 3 Tr 10 180 Td (Watermark) Tj ET";
        assert!(from_commands(&format!("{scan} {mark}")).is_some());
        assert!(from_commands(&format!("{scan} {}", overlay.replace("3 Tr", "0 Tr"))).is_some());
        let separate = "q 70 0 0 60 110 75 cm /Photo Do Q";
        let plan = from_commands(&format!("{scan} {overlay} {separate}")).unwrap();
        assert_eq!(plan.images.len(), 1);
        assert!(plan.images[0][0] > 0.5);
    }
    fn combine(mut pg: OcrPageResultV1, layout: Layout, label: &str) -> String {
        merge(&mut pg, label, layout);
        let mut doc: super::super::contracts::OcrDocumentResultV1 = serde_json::from_value(
            serde_json::json!({"schemaVersion":1,"jobId":"mixed","text":"","warnings":[],"pages":[]})
        ).unwrap();
        doc.pages.push(pg);
        super::super::normalize::normalize_result(&mut doc).unwrap();
        doc.text
    }
    #[test]
    fn selectable_heading_does_not_hide_raster_text_above_or_below() {
        assert_eq!(
            combine(page(), layout(180), "Selectable heading"),
            "Selectable heading\nScan"
        );
        assert_eq!(
            combine(page(), layout(20), "Selectable heading"),
            "Scan\nSelectable heading"
        );
        assert_eq!(combine(page(), layout(180), "Scan"), "Scan\nScan");
    }
    #[test]
    fn searchable_text_replaces_ocr_at_the_same_position_only() {
        let mut pg = page();
        merge(&mut pg, "Scán", layout(102));
        assert_eq!(pg.blocks.len(), 1);
        assert!(pg.blocks[0].native_pdf);
        assert_eq!(pg.blocks[0].text, "Scán");
        assert_eq!(pg.source, "native");
    }
    #[test]
    fn rectified_scan_cannot_jump_in_front_of_its_native_heading() {
        let mut pg = page();
        let mut second = pg.blocks[0].clone();
        second.text = "Last".into();
        second.bounding_box.y = 182.;
        pg.blocks[0].bounding_box.y = 1.;
        pg.blocks.push(second);
        let mut plan = layout(180);
        plan.baselines.push([0.05, 0.9, 0.06]);
        assert_eq!(
            combine(pg, plan, "Title\nCaption"),
            "Title\nScan\nLast\nCaption"
        );
    }

    #[test]
    fn adjacent_text_and_scan_at_the_same_height_both_survive() {
        let mut pg = page();
        let b = &mut pg.blocks[0].bounding_box;
        b.x = 135.;
        b.width = 55.;
        assert_eq!(combine(pg, layout(102), "Left"), "Left\nScan");
    }

    #[test]
    fn image_bleed_past_page_edges_cannot_escape_the_pixel_row() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("input.png");
        let dst = t.path().join("out.png");
        image::RgbImage::new(750, 50).save(&src).unwrap();
        let mut plan = layout(180);
        plan.images = vec![
            [-0.5, 0.1, 0.4, 0.9],
            [0.6, 0.1, 1.0 + f64::EPSILON, 0.9],
            [1.1, 0.1, 1.4, 0.9],
        ];
        mask(&src, &dst, &plan).unwrap();
        let out = image::open(dst).unwrap().to_rgb8();
        assert_eq!(out.get_pixel(749, 20).0, [0; 3]);
        assert_eq!(out.get_pixel(0, 20).0, [0; 3]);
        assert_eq!(out.get_pixel(375, 20).0, [255; 3]);
        assert_eq!(out.get_pixel(749, 0).0, [255; 3]);
    }

    #[test]
    fn header_and_body_stay_on_each_side_of_a_figure_with_many_text_runs() {
        let mut plan = layout(180);
        plan.baselines
            .extend([[0.05, 0.78, 0.04], [0.15, 0.8, 0.02], [0.05, 0.9, 0.06]]);
        assert_eq!(
            combine(page(), plan, "Header\nCaption\nText with exponent"),
            "Header\nScan\nCaption\nText with exponent"
        );
    }

    #[test]
    fn a_guess_across_disjoint_thumbnails_is_not_a_label_inside_a_tile() {
        let mut pg = page();
        let b = &mut pg.blocks[0];
        b.confidence = 0.75;
        b.bounding_box = OcrBoundingBoxV1 {
            x: 30.,
            y: 30.,
            width: 140.,
            height: 100.,
        };
        let mut plan = layout(180);
        plan.images = vec![
            [0.15, 0.15, 0.31, 0.31],
            [0.66, 0.17, 0.83, 0.34],
            [0.16, 0.46, 0.34, 0.63],
            [0.67, 0.44, 0.85, 0.62],
        ];
        let mut small = pg.clone();
        small.blocks[0].bounding_box = OcrBoundingBoxV1 {
            x: 35.,
            y: 35.,
            width: 20.,
            height: 12.,
        };
        merge(&mut small, "Header", plan.clone());
        assert_eq!(small.blocks.len(), 2);
        let mut mosaic = plan.clone();
        mosaic.images = vec![
            [0.15, 0.15, 0.5, 0.4],
            [0.5, 0.15, 0.85, 0.4],
            [0.15, 0.4, 0.5, 0.65],
            [0.5, 0.4, 0.85, 0.65],
        ];
        assert_eq!(combine(pg.clone(), mosaic, "Header"), "Header\nScan");
        assert_eq!(combine(pg, plan, "Header"), "Header");
    }

    #[test]
    fn mask_does_not_modify_original_pixels() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("input.png");
        let dst = t.path().join("out.png");
        image::RgbImage::new(200, 200).save(&src).unwrap();
        mask(&src, &dst, &layout(180)).unwrap();
        let result = image::open(&dst).unwrap().to_rgb8();
        assert_eq!(result.get_pixel(80, 90).0, [0, 0, 0]);
        assert_eq!(result.get_pixel(80, 20).0, [255, 255, 255]);
        assert_eq!(
            image::open(src).unwrap().to_rgb8().get_pixel(80, 20).0,
            [0, 0, 0]
        );
    }
}
