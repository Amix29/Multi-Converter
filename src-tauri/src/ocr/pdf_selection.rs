//! Local glyph placement for ordinary native-text PDF pages.
//! Unsupported rotated/cropped page coordinate systems remain text-view only.
use super::contracts::{OcrBoundingBoxV1, OcrTextBlockV1};
use pdf_extract::{Document, MediaBox, OutputDev, OutputError, Transform};
use std::path::Path;

pub(super) fn read(path: &Path, page: u32, width: u32, height: u32) -> Vec<OcrTextBlockV1> {
    std::panic::catch_unwind(|| extract(path, page, width, height))
        .ok()
        .flatten()
        .unwrap_or_default()
}
fn extract(path: &Path, page: u32, width: u32, height: u32) -> Option<Vec<OcrTextBlockV1>> {
    let doc = Document::load(path).ok()?;
    let id = *doc.get_pages().get(&page)?;
    let mut object = doc.get_object(id).ok()?.as_dict().ok()?;
    // PDFium applies inherited crop and rotation. Do not silently mismatch them.
    for _ in 0..64 {
        if object.has(b"CropBox")
            || object
                .get(b"Rotate")
                .ok()
                .and_then(|o| o.as_i64().ok())
                .is_some_and(|n| n % 360 != 0)
        {
            return None;
        }
        let Some(parent) = object
            .get(b"Parent")
            .ok()
            .and_then(|o| o.as_reference().ok())
        else {
            break;
        };
        object = doc.get_object(parent).ok()?.as_dict().ok()?;
    }
    let mut collector = Glyphs {
        blocks: Vec::new(),
        width: f64::from(width),
        height: f64::from(height),
        sx: 1.0,
        sy: 1.0,
        x0: 0.0,
        y1: 0.0,
    };
    pdf_extract::output_doc_page(&doc, &mut collector, page).ok()?;
    Some(collector.blocks)
}
struct Glyphs {
    blocks: Vec<OcrTextBlockV1>,
    width: f64,
    height: f64,
    sx: f64,
    sy: f64,
    x0: f64,
    y1: f64,
}
impl OutputDev for Glyphs {
    fn begin_page(
        &mut self,
        _: u32,
        b: &MediaBox,
        _: Option<(f64, f64, f64, f64)>,
    ) -> Result<(), OutputError> {
        self.sx = self.width / (b.urx - b.llx);
        self.sy = self.height / (b.ury - b.lly);
        self.x0 = b.llx;
        self.y1 = b.ury;
        Ok(())
    }
    fn end_page(&mut self) -> Result<(), OutputError> {
        Ok(())
    }
    fn begin_word(&mut self) -> Result<(), OutputError> {
        Ok(())
    }
    fn end_word(&mut self) -> Result<(), OutputError> {
        Ok(())
    }
    fn end_line(&mut self) -> Result<(), OutputError> {
        Ok(())
    }
    fn output_character(
        &mut self,
        m: &Transform,
        width: f64,
        _: f64,
        size: f64,
        text: &str,
    ) -> Result<(), OutputError> {
        if self.blocks.len() > 200_000 {
            return Err(std::io::Error::other("PDF selection exceeds limit").into());
        }
        if m.m12.abs() > 0.001 || m.m21.abs() > 0.001 || m.m11 <= 0.0 || m.m22 <= 0.0 {
            return Err(std::io::Error::other("Unsupported glyph transform").into());
        }
        let h = size * m.m22 * self.sy;
        let bounds = OcrBoundingBoxV1 {
            x: (m.m31 - self.x0) * self.sx,
            y: (self.y1 - m.m32) * self.sy - h * 0.85,
            width: width * size * m.m11 * self.sx,
            height: h,
        };
        if ![bounds.x, bounds.y, bounds.width, bounds.height]
            .iter()
            .all(|v| v.is_finite())
            || bounds.x < 0.0
            || bounds.y < 0.0
            || bounds.width <= 0.0
            || bounds.height <= 0.0
        {
            return Ok(());
        }
        self.blocks.push(OcrTextBlockV1 {
            native_pdf: true,
            text: text.into(),
            confidence: 1.0,
            bounding_box: bounds,
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn real_pdf_produces_selectable_glyphs_and_rejects_out_of_range_pages() {
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/formats/sample.pdf");
        let blocks = read(&source, 1, 800, 1200);
        assert!(
            !blocks.is_empty(),
            "The native PDF fixture must expose glyph geometry"
        );
        assert!(
            blocks
                .iter()
                .all(|b| b.bounding_box.width > 0.0 && b.bounding_box.height > 0.0)
        );
        assert!(
            blocks
                .iter()
                .map(|b| b.text.as_str())
                .collect::<String>()
                .contains("Atlas")
        );
        assert!(read(&source, 999, 800, 1200).is_empty());
    }
    #[test]
    fn glyph_bounds_follow_pdf_baseline_and_render_scale() {
        let mut g = Glyphs {
            blocks: vec![],
            width: 800.0,
            height: 1200.0,
            sx: 1.0,
            sy: 1.0,
            x0: 0.0,
            y1: 0.0,
        };
        g.begin_page(
            1,
            &MediaBox {
                llx: 0.0,
                lly: 0.0,
                urx: 400.0,
                ury: 600.0,
            },
            None,
        )
        .unwrap();
        let mut m = Transform::identity();
        m.m31 = 40.0;
        m.m32 = 500.0;
        g.output_character(&m, 0.5, 0.0, 20.0, "é").unwrap();
        let b = &g.blocks[0].bounding_box;
        assert_eq!((b.x, b.y, b.width, b.height), (80.0, 166.0, 20.0, 40.0));
        m.m12 = 1.0;
        assert!(g.output_character(&m, 0.5, 0.0, 20.0, "é").is_err());
    }
}
