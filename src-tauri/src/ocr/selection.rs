//! Bounded, process-local previews of the actual OCR coordinate plane.
//! Tokens disclose no filesystem paths and are never persisted in recovery data.
use super::contracts::{OcrDocumentResultV1, OcrPageResultV1};
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

struct Entry {
    token: String,
    source: PathBuf,
    folder: tempfile::TempDir,
    bytes: u64,
}
static PREVIEWS: OnceLock<Mutex<VecDeque<Entry>>> = OnceLock::new();
const MAX_BYTES: u64 = 256 * 1024 * 1024;
pub(super) fn attach_image(
    result: &mut OcrDocumentResultV1,
    output: &Path,
    source: &str,
    width: u32,
    height: u32,
) -> Result<(), String> {
    if let Some(page) = result.pages.first_mut() {
        capture(page, output, Path::new(source))?;
        if page.selection_preview.is_none() {
            page.width = width;
            page.height = height;
        }
    }
    Ok(())
}
pub(crate) fn clear() {
    if let Some(store) = PREVIEWS.get()
        && let Ok(mut store) = store.lock()
    {
        store.clear();
    }
}

pub(super) fn capture(
    page: &mut OcrPageResultV1,
    output: &Path,
    source: &Path,
) -> Result<(), String> {
    let image_path = output.with_extension("preview.png");
    page.selection_preview = None;
    if !image_path.is_file()
        || !matches!(
            page.coordinate_space.as_deref(),
            Some("source" | "rectified")
        )
    {
        page.coordinate_space = None;
        return Ok(());
    }
    let (width, height) = image::image_dimensions(&image_path).map_err(|e| e.to_string())?;
    if width != page.width
        || height != page.height
        || u64::from(width) * u64::from(height) > 120_000_000
    {
        return Err("OCR_RESULT_GEOMETRY:Invalid selection dimensions".into());
    }
    for block in &page.blocks {
        let b = &block.bounding_box;
        if ![b.x, b.y, b.width, b.height].iter().all(|x| x.is_finite())
            || b.x < 0.0
            || b.y < 0.0
            || b.width < 0.0
            || b.height < 0.0
            || b.x + b.width > f64::from(width) + 1.0
            || b.y + b.height > f64::from(height) + 1.0
        {
            page.coordinate_space = None;
            return Ok(());
        }
    }
    let folder = crate::private_temp::builder("mc-ocr-selection-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let target = folder.path().join("page.png");
    image::open(&image_path)
        .map_err(|e| e.to_string())?
        .thumbnail(width.min(2000), height.min(2000))
        .save(&target)
        .map_err(|e| e.to_string())?;
    let bytes = std::fs::metadata(&target).map_err(|e| e.to_string())?.len();
    if bytes > 24 * 1024 * 1024 {
        page.coordinate_space = None;
        return Ok(());
    }
    let token = uuid::Uuid::new_v4().to_string();
    let mut store = PREVIEWS
        .get_or_init(Default::default)
        .lock()
        .map_err(|e| e.to_string())?;
    while store.len() >= 128 || store.iter().map(|e| e.bytes).sum::<u64>() + bytes > MAX_BYTES {
        store.pop_front();
    }
    store.push_back(Entry {
        token: token.clone(),
        source: source.to_path_buf(),
        folder,
        bytes,
    });
    page.selection_preview = Some(token);
    Ok(())
}

pub(super) fn copy(token: &str, source: &Path, destination: &Path) -> Result<(), String> {
    let store = PREVIEWS
        .get_or_init(Default::default)
        .lock()
        .map_err(|e| e.to_string())?;
    let entry = store
        .iter()
        .find(|entry| entry.token == token && entry.source == source)
        .ok_or("OCR_PREVIEW_EXPIRED")?;
    std::fs::copy(entry.folder.path().join("page.png"), destination).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selection_rejects_unknown_tokens_and_cross_file_reads() {
        let dir = tempfile::tempdir().unwrap();
        assert!(
            copy(
                "unknown",
                Path::new("original.png"),
                &dir.path().join("out.png")
            )
            .is_err()
        );
        assert!(!dir.path().join("out.png").exists());
    }

    #[test]
    fn captured_frame_matches_geometry_and_is_bound_to_its_source() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("result.json");
        image::RgbImage::from_pixel(200, 100, image::Rgb([12, 34, 56]))
            .save(output.with_extension("preview.png"))
            .unwrap();
        let source = dir.path().join("source.png");
        let mut page: OcrPageResultV1 = serde_json::from_value(serde_json::json!({
            "pageNumber": 1, "source": "ocr", "width": 200, "height": 100,
            "coordinateSpace": "rectified", "text": "Texte", "warnings": [],
            "blocks": [{"text":"Texte", "confidence": 0.9,
                "boundingBox": {"x": 20, "y": 30, "width": 80, "height": 20}}]
        }))
        .unwrap();
        capture(&mut page, &output, &source).unwrap();
        let token = page.selection_preview.clone().unwrap();
        let destination = dir.path().join("copy.png");
        assert!(copy(&token, &dir.path().join("other.png"), &destination).is_err());
        assert!(!destination.exists());
        copy(&token, &source, &destination).unwrap();
        assert_eq!(image::image_dimensions(&destination).unwrap(), (200, 100));
        assert_eq!(
            image::open(&destination)
                .unwrap()
                .to_rgb8()
                .get_pixel(0, 0)
                .0,
            [12, 34, 56]
        );
        page.blocks[0].bounding_box.x = 190.0;
        capture(&mut page, &output, &source).unwrap();
        assert!(page.selection_preview.is_none());
        assert!(page.coordinate_space.is_none());
        page.coordinate_space = Some("rectified".into());
        page.width = 199;
        assert!(
            capture(&mut page, &output, &source)
                .unwrap_err()
                .contains("GEOMETRY")
        );
    }
}
