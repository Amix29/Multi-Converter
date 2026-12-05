use crate::converters::{self, ExternalCommandProgress};
use base64::Engine;
use std::{path::Path, time::Duration};
use tauri::AppHandle;

#[derive(serde::Serialize)]
pub struct PagePreview {
    image: String,
    width: u32,
    height: u32,
    blocks: Vec<super::contracts::OcrTextBlockV1>,
}

/// Render one local page on demand. No arbitrary file bytes are exposed to the WebView.
#[tauri::command]
pub async fn preview_ocr_page(
    app: AppHandle,
    path: String,
    page: u32,
    thumbnail: Option<bool>,
    selection: Option<String>,
) -> Result<PagePreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        render(
            &app,
            &path,
            page,
            thumbnail.unwrap_or(false),
            selection.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
fn render(
    app: &AppHandle,
    path: &str,
    page: u32,
    thumbnail: bool,
    selection: Option<&str>,
) -> Result<PagePreview, String> {
    if !(1..=2000).contains(&page) {
        return Err("Invalid page".into());
    }
    let source = Path::new(path);
    let temp = crate::private_temp::builder("mc-reader-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let png = temp.path().join("page.png");
    if let Some(token) = selection {
        super::selection::copy(token, source, &png)?;
    } else if source
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
    {
        super::pdf::validate_pdf(source)?;
        let engine = converters::engine_path(app, "pdfium").map_err(|e| e.to_string())?;
        converters::run_external_command_with_progress(
            converters::engine_command(&engine)
                .arg("--render")
                .arg(source)
                .arg(&png)
                .arg("--page")
                .arg(page.to_string())
                .arg("--format")
                .arg("png")
                .arg("--dpi")
                .arg(if thumbnail { "36" } else { "96" }),
            "PDFium",
            Duration::from_secs(60),
            ExternalCommandProgress {
                app,
                job_id: "reader-preview",
                phase: "Preview",
                start: 0,
                max: 100,
            },
        )
        .map_err(|e| e.to_string())?;
    } else {
        if page != 1 {
            return Err("Invalid image page".into());
        }
        let prepared = super::validation::prepare_image(path)?;
        let image = image::open(prepared.path).map_err(|e| e.to_string())?;
        image
            .thumbnail(image.width().min(2000), image.height().min(2000))
            .save(&png)
            .map_err(|e| e.to_string())?;
    }
    if std::fs::metadata(&png).map_err(|e| e.to_string())?.len() > 24 * 1024 * 1024 {
        return Err("Preview exceeds size limit".into());
    }
    let bytes = std::fs::read(&png).map_err(|e| e.to_string())?;
    let (width, height) = image::image_dimensions(&png).map_err(|e| e.to_string())?;
    Ok(PagePreview {
        blocks: if !thumbnail
            && selection.is_none()
            && source
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
        {
            super::pdf_selection::read(source, page, width, height)
        } else {
            Vec::new()
        },
        width,
        height,
        image: format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ),
    })
}
