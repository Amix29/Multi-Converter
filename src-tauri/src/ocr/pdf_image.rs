use std::path::{Path, PathBuf};

pub(super) struct CroppedPage {
    pub path: PathBuf,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

pub(super) fn crop_light_page_border(source: &Path, output: &Path) -> Result<CroppedPage, String> {
    let image = image::open(source).map_err(|error| format!("OCR_IMAGE_CORRUPT:{error}"))?;
    let rgb = image.to_rgb8();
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
        return Ok(());
    }
    let corrected = image::open(&preview).map_err(|e| e.to_string())?;
    if corrected.width() != page.width || corrected.height() != page.height {
        return Err("OCR_RESULT_GEOMETRY:Invalid PDF selection dimensions".into());
    }
    let mut full = image::open(rendered).map_err(|e| e.to_string())?;
    let corrected = corrected.resize_exact(
        crop.width,
        crop.height,
        image::imageops::FilterType::Lanczos3,
    );
    image::imageops::overlay(&mut full, &corrected, i64::from(crop.x), i64::from(crop.y));
    let sx = f64::from(crop.width) / f64::from(page.width);
    let sy = f64::from(crop.height) / f64::from(page.height);
    for block in &mut page.blocks {
        let b = &mut block.bounding_box;
        b.x = f64::from(crop.x) + b.x * sx;
        b.y = f64::from(crop.y) + b.y * sy;
        b.width *= sx;
        b.height *= sy;
    }
    page.width = full.width();
    page.height = full.height();
    full.save(&preview).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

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
