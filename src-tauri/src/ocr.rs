mod contracts;
mod normalize;
pub(crate) mod pdf;
mod pdf_image;
mod pdf_layout;
mod pdf_mixed;
mod pdf_selection;
pub mod preview;
pub(crate) mod runtime;
mod runtime_archive;
pub(crate) mod selection;
mod supervisor;
mod validation;
mod worker_platform;

pub use contracts::{OcrDocumentResultV1, OcrRuntimeInfoV1};
pub use supervisor::OcrState;
#[cfg(all(test, debug_assertions))]
pub(crate) use supervisor::tests::check_native_reader;

use tauri::{AppHandle, State};

#[tauri::command]
pub async fn get_ocr_runtime_info(app: AppHandle) -> Result<OcrRuntimeInfoV1, String> {
    tauri::async_runtime::spawn_blocking(move || runtime::runtime_info(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn recognize_image(
    app: AppHandle,
    state: State<'_, OcrState>,
    path: String,
    job_id: String,
) -> Result<OcrDocumentResultV1, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = std::path::Path::new(&path);
        if source
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
        {
            state.recognize_pdf(&app, source, &job_id)
        } else {
            state.recognize_image(&app, &path, &job_id)
        }
    })
    .await
    .map_err(|error| format!("OCR_TASK_FAILED:{error}"))?
}

#[tauri::command]
pub fn cancel_ocr(state: State<'_, OcrState>, job_id: String) -> bool {
    state.cancel(&job_id)
}
