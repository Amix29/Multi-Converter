use std::path::{Path, PathBuf};

pub(super) struct CroppedPage {
    pub path: PathBuf,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

pub(super) fn crop_light_page_border(source: &Path, output: &Path) -> Result<CroppedPage, String> {
    let image = super::validation::decode_rendered_page(source)?;
    let pixels;
    let rgb = match image.as_rgb8() {
        Some(rgb) => rgb,
        None => {
            pixels = image.to_rgb8();
            &pixels
        }
    };
    let (width, height) = rgb.dimensions();
    let mut bounds: Option<(u32, u32, u32, u32)> = None;
    for (x, y, pixel) in rgb.enumerate_pixels() {
        if pixel.0.iter().all(|channel| *channel >= 245) {
            continue;
        }
        bounds = Some(match bounds {
            Some((left, top, right, bottom)) => {
                (left.min(x), top.min(y), right.max(x), bottom.max(y))
            }
            None => (x, y, x, y),
        });
    }
    let Some((left, top, right, bottom)) = bounds else {
        return Ok(CroppedPage {
            path: source.to_path_buf(),
            x: 0,
            y: 0,
            width,
            height,
        });
    };
    let content_height = bottom - top + 1;
    let margin = content_height.saturating_mul(2).max(24);
    let left = left.saturating_sub(margin);
    let top = top.saturating_sub(margin);
    let right = right.saturating_add(margin).min(width - 1);
    let bottom = bottom.saturating_add(margin).min(height - 1);
    let crop_width = right - left + 1;
    let crop_height = bottom - top + 1;
    if u64::from(crop_width) * u64::from(crop_height) * 10
        >= u64::from(width) * u64::from(height) * 9
    {
        return Ok(CroppedPage {
            path: source.to_path_buf(),
            x: 0,
            y: 0,
            width,
            height,
        });
    }
    image
        .crop_imm(left, top, crop_width, crop_height)
        .save_with_format(output, image::ImageFormat::Png)
        .map_err(|error| format!("OCR_IMAGE_NORMALIZE:{error}"))?;
    super::validation::validate_size(output)?;
    Ok(CroppedPage {
        path: output.to_path_buf(),
        x: left,
        y: top,
        width: crop_width,
        height: crop_height,
    })
}

/// Restore the surrounding PDF page after recognition. Selection follows the
/// corrected pixels, while page dimensions and blank margins remain intact.
pub(super) fn restore_selection_page(
    page: &mut super::contracts::OcrPageResultV1,
    output: &Path,
    rendered: &Path,
    crop: &CroppedPage,
) -> Result<(), String> {
    let preview = output.with_extension("preview.png");
    if page.coordinate_space.is_none() || !preview.is_file() {
        let dims = image::image_dimensions(rendered).map_err(|e| e.to_string())?;
        return restore_crop_geometry(page, crop, dims);
    }
    let size = image::image_dimensions(rendered).map_err(|e| e.to_string())?;
    let corrected = image::open(&preview).map_err(|e| e.to_string())?;
    if corrected.width() != page.width || corrected.height() != page.height {
        return Err("OCR_RESULT_GEOMETRY:Invalid PDF selection dimensions".into());
    }
    // A one-to-one preview already fills the frame. Keep rectified pixels
    // as supplied by the worker, without resampling or encoding them again.
    if crop.x == 0
        && crop.y == 0
        && size == (crop.width, crop.height)
        && size == (page.width, page.height)
    {
        return Ok(());
    }
    let mut full = image::open(rendered).map_err(|e| e.to_string())?;
    let corrected = corrected.resize_exact(
        crop.width,
        crop.height,
        image::imageops::FilterType::Lanczos3,
    );
    image::imageops::overlay(&mut full, &corrected, i64::from(crop.x), i64::from(crop.y));
    restore_crop_geometry(page, crop, (full.width(), full.height()))?;
    full.save(&preview).map_err(|e| e.to_string())
}

// Workers without a preview return boxes in cropped image coordinates too.
// For a mixed page the unmasked PDF is always the selection preview.
pub(super) fn restore_crop_geometry(
    page: &mut super::contracts::OcrPageResultV1,
    crop: &CroppedPage,
    full_size: (u32, u32),
) -> Result<(), String> {
    if page.width == 0 || page.height == 0 {
        return Err("OCR_RESULT_GEOMETRY:Empty OCR coordinate space".into());
    }
    let sx = f64::from(crop.width) / f64::from(page.width);
    let sy = f64::from(crop.height) / f64::from(page.height);
    for block in &mut page.blocks {
        let b = &mut block.bounding_box;
        b.x = f64::from(crop.x) + b.x * sx;
        b.y = f64::from(crop.y) + b.y * sy;
        b.width *= sx;
        b.height *= sy;
    }
    (page.width, page.height) = full_size;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_size_preview_keeps_rectification_and_rejects_bad_geometry() {
        let temp = tempfile::tempdir().unwrap();
        let rendered = temp.path().join("page.png");
        let output = temp.path().join("result.json");
        let preview = output.with_extension("preview.png");
        image::RgbImage::new(90, 50).save(&rendered).unwrap();
        let crop = crop_light_page_border(&rendered, &temp.path().join("crop.png")).unwrap();
        assert_eq!(crop.path, rendered);
        image::RgbImage::from_pixel(90, 50, image::Rgb([27, 38, 42]))
            .save(&preview)
            .unwrap();
        let before = std::fs::read(&preview).unwrap();
        let mut page: super::super::contracts::OcrPageResultV1 =
            serde_json::from_value(serde_json::json!({
                "pageNumber":1,"source":"ocr","width":90,"height":50,"text":"","warnings":[],
                "coordinateSpace":"rectified","blocks":[]
            }))
            .unwrap();
        restore_selection_page(&mut page, &output, &rendered, &crop).unwrap();
        assert_eq!(std::fs::read(&preview).unwrap(), before);
        page.width = 89;
        assert!(restore_selection_page(&mut page, &output, &rendered, &crop).is_err());
    }

    #[test]
    fn private_raster_must_be_a_decodable_png() {
        let temp = tempfile::tempdir().unwrap();
        let page = temp.path().join("page.png");
        let crop = temp.path().join("crop.png");
        let mut png = Vec::new();
        image::RgbImage::new(64, 64)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        std::fs::write(&page, &png[..png.len() / 2]).unwrap();
        assert!(crop_light_page_border(&page, &crop).is_err());
        assert!(!crop.exists());
    }
    #[test]
    fn mixed_page_without_preview_restores_origin_before_native_line_sorting() {
        let crop = CroppedPage {
            path: "crop.png".into(),
            x: 25,
            y: 80,
            width: 300,
            height: 100,
        };
        let mut page: super::super::contracts::OcrPageResultV1 =
            serde_json::from_value(serde_json::json!({
                "pageNumber":1,"source":"ocr","width":150,"height":50,"text":"Scan","warnings":[],
                "blocks":[{"text":"Scan","confidence":1,
                    "boundingBox":{"x":5,"y":4,"width":60,"height":10}}]
            }))
            .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let original = dir.path().join("page.png");
        image::RgbImage::new(600, 800).save(&original).unwrap();
        restore_selection_page(&mut page, &dir.path().join("output.json"), &original, &crop)
            .unwrap();
        let b = &page.blocks[0].bounding_box;
        assert_eq!((b.x, b.y, b.width, b.height), (35., 88., 120., 20.));
        assert_eq!((page.width, page.height), (600, 800));
        page.width = 0;
        assert!(restore_crop_geometry(&mut page, &crop, (600, 800)).is_err());
    }

    #[test]
    fn light_pdf_margins_are_cropped_without_rescaling_content() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("page.png");
        let output = temp.path().join("cropped.png");
        let mut page = image::RgbImage::from_pixel(200, 200, image::Rgb([255, 255, 255]));
        for y in 90..110 {
            for x in 60..140 {
                page.put_pixel(x, y, image::Rgb([20, 20, 20]));
            }
        }
        page.save(&source).unwrap();
        let cropped = crop_light_page_border(&source, &output).unwrap();
        let dimensions = image::GenericImageView::dimensions(&image::open(cropped.path).unwrap());
        assert!(dimensions.0 < 200 && dimensions.1 < 200);
        assert!(dimensions.0 >= 80 && dimensions.1 >= 20);
    }

    #[test]
    fn selection_restores_pdf_margins_and_maps_boxes_to_the_full_page() {
        let temp = tempfile::tempdir().unwrap();
        let rendered = temp.path().join("page.png");
        let output = temp.path().join("result.json");
        image::RgbImage::from_pixel(540, 960, image::Rgb([255, 255, 255]))
            .save(&rendered)
            .unwrap();
        image::RgbImage::from_pixel(100, 50, image::Rgb([20, 40, 60]))
            .save(output.with_extension("preview.png"))
            .unwrap();
        let mut page = serde_json::from_value(serde_json::json!({
            "pageNumber":1,"source":"ocr","width":100,"height":50,"text":"Test","warnings":[],
            "coordinateSpace":"rectified","blocks":[{"text":"Test","confidence":1,
            "boundingBox":{"x":10,"y":5,"width":40,"height":10}}]
        }))
        .unwrap();
        let crop = CroppedPage {
            path: rendered.clone(),
            x: 40,
            y: 80,
            width: 200,
            height: 100,
        };
        restore_selection_page(&mut page, &output, &rendered, &crop).unwrap();
        assert_eq!((page.width, page.height), (540, 960));
        let b = &page.blocks[0].bounding_box;
        assert_eq!((b.x, b.y, b.width, b.height), (60.0, 90.0, 80.0, 20.0));
        let pixels = image::open(output.with_extension("preview.png"))
            .unwrap()
            .to_rgb8();
        assert_eq!(pixels.get_pixel(0, 0).0, [255, 255, 255]);
        assert_eq!(pixels.get_pixel(40, 80).0, [20, 40, 60]);
    }
}
