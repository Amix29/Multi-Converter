use super::contracts::{
    OcrBoundingBoxV1, OcrDocumentResultV1, OcrPageResultV1, OcrProgressV1, OcrTextBlockV1,
    OcrWarningV1,
};
use super::pdf_image::crop_light_page_border;
use super::pdf_mixed;
use super::supervisor::{OcrState, emit, ensure_not_canceled};
use super::{normalize, runtime};
use crate::converters::{self, ExternalCommandProgress};
use serde::Deserialize;
use std::fs;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;
use tauri::AppHandle;

#[path = "pdf_artwork.rs"]
mod artwork;

const MAX_PDF_BYTES: u64 = 128 * 1024 * 1024;
const MAX_PDF_PAGES: usize = 2_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PdfTextInspection {
    schema_version: u8,
    page_count: usize,
    pages: Vec<PdfTextPage>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PdfTextPage {
    page_number: usize,
    width_points: f32,
    height_points: f32,
    text: String,
    alphanumeric_characters: usize,
    invalid_character_ratio: f64,
    usable: bool,
}

pub(super) fn recognize_pdf(
    state: &OcrState,
    app: &AppHandle,
    source: &Path,
    job_id: &str,
    canceled: Arc<AtomicBool>,
) -> Result<OcrDocumentResultV1, String> {
    ensure_not_canceled(&canceled)?;
    validate_pdf(source)?;
    ensure_not_canceled(&canceled)?;
    emit(
        app,
        OcrProgressV1::document(job_id, 3, "inspecting", None, None),
    );
    let pdfium = converters::engine_path(app, "pdfium").map_err(|error| error.to_string())?;
    let temporary = crate::private_temp::builder("multi-converter-ocr-pdf-")
        .tempdir()
        .map_err(|error| error.to_string())?;
    let inspection_path = temporary.path().join("inspection.json");
    converters::run_external_command_with_progress(
        converters::engine_command(&pdfium)
            .arg("--inspect-text")
            .arg(source)
            .arg(&inspection_path),
        "PDFium",
        Duration::from_secs(180),
        ExternalCommandProgress {
            app,
            job_id,
            phase: "Inspection PDFium",
            start: 4,
            max: 12,
        },
    )
    .map_err(|error| classify_pdfium_error(&error.to_string()))?;
    ensure_not_canceled(&canceled)?;
    let inspection = read_inspection(&inspection_path)?;
    ensure_not_canceled(&canceled)?;
    let layouts = pdf_mixed::inspect(source, inspection.pages.iter().map(|p| p.usable), &canceled)?;
    let selected = if inspection.pages.iter().any(|page| !page.usable)
        || layouts.iter().any(Option::is_some)
    {
        let mut runtime_progress = |phase: &'static str, value: u8| {
            emit(
                app,
                OcrProgressV1::document(
                    job_id,
                    map_runtime_progress(phase, value),
                    phase,
                    None,
                    Some(inspection.page_count as u32),
                ),
            );
        };
        Some(runtime::selected_runtime(
            app,
            &canceled,
            &mut runtime_progress,
        )?)
    } else {
        None
    };
    let mut pages = Vec::with_capacity(inspection.page_count);
    let mut warnings = Vec::new();

    for (inspected, layout) in inspection.pages.into_iter().zip(layouts) {
        ensure_not_canceled(&canceled)?;
        let native_only = inspected.usable && layout.is_none();
        let page_number = u32::try_from(inspected.page_number)
            .map_err(|_| "OCR_PDF_PAGES:Numéro de page invalide.".to_string())?;
        let progress = 18 + ((inspected.page_number * 74) / inspection.page_count.max(1)) as u8;
        emit(
            app,
            OcrProgressV1::document(
                job_id,
                progress.min(92),
                if native_only {
                    "native-text"
                } else {
                    "recognizing"
                },
                Some(page_number),
                Some(inspection.page_count as u32),
            ),
        );
        let page = if native_only {
            native_page(inspected, page_number)
        } else {
            recognize_scanned_page(
                state,
                app,
                selected.as_ref().ok_or_else(|| {
                    "OCR_RUNTIME_MISSING:Le runtime OCR requis est absent.".to_string()
                })?,
                source,
                temporary.path(),
                inspected,
                layout,
                page_number,
                job_id,
                canceled.clone(),
            )?
        };
        warnings.extend(page.warnings.iter().cloned());
        pages.push(page);
    }

    ensure_not_canceled(&canceled)?;
    let mut result = OcrDocumentResultV1 {
        schema_version: 1,
        job_id: job_id.to_string(),
        text: String::new(),
        pages,
        warnings,
    };
    normalize::normalize_result(&mut result)?;
    emit(
        app,
        OcrProgressV1::document(
            job_id,
            100,
            "completed",
            Some(inspection.page_count as u32),
            Some(inspection.page_count as u32),
        ),
    );
    Ok(result)
}

#[allow(clippy::too_many_arguments)]
fn recognize_scanned_page(
    state: &OcrState,
    app: &AppHandle,
    selected: &runtime::ResolvedRuntime,
    source: &Path,
    temporary: &Path,
    inspected: PdfTextPage,
    layout: Option<super::pdf_layout::Layout>,
    page_number: u32,
    job_id: &str,
    canceled: Arc<AtomicBool>,
) -> Result<OcrPageResultV1, String> {
    ensure_not_canceled(&canceled)?;
    let rendered = temporary.join(format!("page-{page_number:04}.png"));
    converters::run_external_command_with_progress(
        converters::engine_command(
            &converters::engine_path(app, "pdfium").map_err(|error| error.to_string())?,
        )
        .arg("--render")
        .arg(source)
        .arg(&rendered)
        .arg("--page")
        .arg(page_number.to_string())
        .arg("--format")
        .arg("png")
        .arg("--dpi")
        .arg("300"),
        "PDFium",
        Duration::from_secs(180),
        ExternalCommandProgress {
            app,
            job_id,
            phase: "Rendu OCR PDF",
            start: 12,
            max: 90,
        },
    )
    .map_err(|error| classify_pdfium_error(&error.to_string()))?;
    ensure_not_canceled(&canceled)?;
    let masked = temporary.join(format!("page-{page_number:04}-images.png"));
    let input = if let Some(layout) = &layout {
        pdf_mixed::mask(&rendered, &masked, layout)?;
        &masked
    } else {
        &rendered
    };
    let cropped = crop_light_page_border(
        input,
        &temporary.join(format!("page-{page_number:04}-cropped.png")),
    )?;
    ensure_not_canceled(&canceled)?;
    let output = temporary.join(format!("page-{page_number:04}-ocr.json"));
    state.execute_worker(selected, &cropped.path, &output, job_id, canceled.clone())?;
    ensure_not_canceled(&canceled)?;
    let bytes = fs::read(&output).map_err(|error| format!("OCR_RESULT_MISSING:{error}"))?;
    let result: OcrDocumentResultV1 =
        serde_json::from_slice(&bytes).map_err(|error| format!("OCR_RESULT_INVALID:{error}"))?;
    let mut page = result
        .pages
        .into_iter()
        .next()
        .ok_or_else(|| "OCR_RESULT_INVALID:Le moteur n’a renvoyé aucune page.".to_string())?;
    page.page_number = page_number;
    if layout.is_some() {
        artwork::remove_noise(&mut page, &cropped.path);
        let dims = image::image_dimensions(&rendered).map_err(|e| e.to_string())?;
        super::pdf_image::restore_crop_geometry(&mut page, &cropped, dims)?;
        // The worker saw only image regions. Never expose the masked preview.
        page.selection_preview = None;
        page.coordinate_space = None;
    } else {
        super::pdf_image::restore_selection_page(&mut page, &output, &rendered, &cropped)?;
        super::selection::capture(&mut page, &output, source)?;
    }
    let width = inspected.width_points.max(1.0).round() as u32;
    let height = inspected.height_points.max(1.0).round() as u32;
    // Both worker paths now return boxes in the full raster coordinate space.
    for block in &mut page.blocks {
        block.bounding_box.x *= f64::from(width) / f64::from(page.width);
        block.bounding_box.width *= f64::from(width) / f64::from(page.width);
        block.bounding_box.y *= f64::from(height) / f64::from(page.height);
        block.bounding_box.height *= f64::from(height) / f64::from(page.height);
    }
    page.width = width;
    page.height = height;
    if let Some(layout) = layout {
        pdf_mixed::merge(&mut page, &inspected.text, layout);
    } else if inspected.alphanumeric_characters > 0 && !has_recognized_text(&page) {
        preserve_native_fragment(&mut page, &inspected.text);
    }
    Ok(page)
}

fn has_recognized_text(page: &OcrPageResultV1) -> bool {
    !page.text.trim().is_empty() || page.blocks.iter().any(|b| !b.text.trim().is_empty())
}

fn preserve_native_fragment(page: &mut OcrPageResultV1, text: &str) {
    page.text = normalize::normalize_text(text);
    page.blocks = native_blocks(&page.text, page.width, page.height);
    page.coordinate_space = None;
    page.selection_preview = None;
    page.source = "native-fallback".to_string();
    page.warnings.push(OcrWarningV1 {
        code: "ocr-empty-native-fallback".to_string(),
        message: "L’OCR de cette page est vide ; le fragment de texte natif a été conservé."
            .to_string(),
        page_number: Some(page.page_number),
    });
}

fn map_runtime_progress(phase: &str, value: u8) -> u8 {
    let value = value.min(100);
    match phase {
        "extracting-runtime" => 12 + ((u16::from(value) * 2) / 100) as u8,
        "verifying-runtime" => 14 + ((u16::from(value) * 2) / 100) as u8,
        "verifying-models" => 16 + ((u16::from(value) * 2) / 100) as u8,
        _ => 12,
    }
}

fn native_page(inspected: PdfTextPage, page_number: u32) -> OcrPageResultV1 {
    let text = normalize::normalize_text(&inspected.text);
    let width = inspected.width_points.max(0.0).round() as u32;
    let height = inspected.height_points.max(0.0).round() as u32;
    OcrPageResultV1 {
        coordinate_space: None,
        selection_preview: None,
        page_number,
        source: "native".to_string(),
        width,
        height,
        blocks: native_blocks(&text, width, height),
        text,
        warnings: Vec::new(),
    }
}

fn native_blocks(text: &str, width: u32, height: u32) -> Vec<OcrTextBlockV1> {
    if text.is_empty() {
        return Vec::new();
    }
    vec![OcrTextBlockV1 {
        native_pdf: true,
        text: text.to_string(),
        confidence: 1.0,
        bounding_box: OcrBoundingBoxV1 {
            x: 0.0,
            y: 0.0,
            width: f64::from(width),
            height: f64::from(height),
        },
    }]
}

pub(super) fn validate_pdf(source: &Path) -> Result<(), String> {
    if !source.is_absolute() || !source.is_file() {
        return Err("OCR_SOURCE_INVALID:Le PDF est introuvable.".to_string());
    }
    let metadata = fs::metadata(source).map_err(|error| error.to_string())?;
    if metadata.len() > MAX_PDF_BYTES {
        return Err("OCR_SOURCE_LIMIT:Le PDF dépasse 128 Mio.".to_string());
    }
    let mut header = [0u8; 5];
    File::open(source)
        .and_then(|mut file| file.read_exact(&mut header))
        .map_err(|error| format!("OCR_PDF_CORRUPT:{error}"))?;
    if &header != b"%PDF-" {
        return Err("OCR_PDF_TYPE:Le type réel du fichier n’est pas PDF.".to_string());
    }
    Ok(())
}

fn read_inspection(path: &Path) -> Result<PdfTextInspection, String> {
    let metadata = fs::metadata(path).map_err(|error| format!("OCR_PDF_INSPECT:{error}"))?;
    if metadata.len() > 64 * 1024 * 1024 {
        return Err("OCR_TEXT_LIMIT:L’inspection PDF dépasse 64 Mio.".to_string());
    }
    let inspection: PdfTextInspection = serde_json::from_slice(
        &fs::read(path).map_err(|error| format!("OCR_PDF_INSPECT:{error}"))?,
    )
    .map_err(|error| format!("OCR_PDF_INSPECT:{error}"))?;
    if inspection.schema_version != 1
        || inspection.page_count == 0
        || inspection.page_count > MAX_PDF_PAGES
        || inspection.pages.len() != inspection.page_count
    {
        return Err("OCR_PDF_PAGES:Nombre de pages PDF invalide.".to_string());
    }
    for (index, page) in inspection.pages.iter().enumerate() {
        if page.page_number != index + 1
            || page.page_number > inspection.page_count
            || page.invalid_character_ratio.is_nan()
            || page.usable
                != (page.alphanumeric_characters >= 12 && page.invalid_character_ratio < 0.02)
        {
            return Err("OCR_PDF_INSPECT:Inspection de page incohérente.".to_string());
        }
    }
    Ok(inspection)
}

fn classify_pdfium_error(error: &str) -> String {
    let lower = error.to_ascii_lowercase();
    if lower.contains("password") || lower.contains("mot de passe") {
        "OCR_PDF_PASSWORD:Les PDF protégés par mot de passe ne sont pas pris en charge.".to_string()
    } else {
        format!("OCR_PDF_CORRUPT:{error}")
    }
}

pub(crate) fn semantic_html(result: &OcrDocumentResultV1) -> String {
    let sections = result
        .pages
        .iter()
        .map(|page| {
            let escaped = html_escape::encode_text(&page.text).replace('\n', "<br>\n");
            format!(
                "<section data-page=\"{}\" aria-label=\"Page {}\"><p>{}</p></section>",
                page.page_number, page.page_number, escaped
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "<!doctype html>\n<html lang=\"fr\">\n<head><meta charset=\"utf-8\"><title>Document OCR</title></head>\n<body>\n{sections}\n</body>\n</html>\n"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inspection_threshold_is_revalidated() {
        let page = PdfTextPage {
            page_number: 1,
            width_points: 595.0,
            height_points: 842.0,
            text: "douze lettres utiles".to_string(),
            alphanumeric_characters: 18,
            invalid_character_ratio: 0.0,
            usable: true,
        };
        assert_eq!(native_page(page, 1).source, "native");
    }

    #[test]
    fn runtime_preparation_progress_precedes_page_processing() {
        assert_eq!(map_runtime_progress("extracting-runtime", 0), 12);
        assert_eq!(map_runtime_progress("extracting-runtime", 100), 14);
        assert_eq!(map_runtime_progress("verifying-runtime", 100), 16);
        assert_eq!(map_runtime_progress("verifying-models", 100), 18);
    }

    #[test]
    fn recognized_blocks_are_not_empty_before_document_normalization() {
        let mut page: OcrPageResultV1 = serde_json::from_value(serde_json::json!({
            "pageNumber":1, "source":"ocr", "width":99, "height":77, "text":"", "warnings":[],
            "blocks":[{"text":"Page 1","confidence":0.97,
                "boundingBox":{"x":2,"y":3,"width":46,"height":11}}]
        }))
        .unwrap();
        assert!(has_recognized_text(&page));
        page.blocks[0].text = " ".into();
        assert!(!has_recognized_text(&page));
    }

    #[test]
    fn native_fragment_cannot_reuse_the_empty_ocr_selection_plane() {
        let mut page = OcrPageResultV1 {
            page_number: 2,
            source: "ocr".into(),
            width: 595,
            height: 842,
            text: String::new(),
            blocks: Vec::new(),
            warnings: Vec::new(),
            coordinate_space: Some("rectified".into()),
            selection_preview: Some("old-frame".into()),
        };
        preserve_native_fragment(&mut page, "Été 2026");
        assert_eq!(page.text, "Été 2026");
        assert_eq!(page.source, "native-fallback");
        assert!(page.selection_preview.is_none());
        assert!(page.coordinate_space.is_none());
        assert_eq!(page.blocks[0].bounding_box.width, 595.0);
        assert_eq!(page.blocks[0].bounding_box.height, 842.0);
        assert_eq!(page.warnings[0].page_number, Some(2));
    }
}
