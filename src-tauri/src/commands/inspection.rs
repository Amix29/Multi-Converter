use super::CommandResult;
use crate::{
    converters::{
        self,
        inspection::{ImagePreview, SizeEstimate, SizeRequest},
    },
    ocr,
};
use std::sync::{Mutex, mpsc};
use std::time::Duration;
use tauri::{AppHandle, Manager};

static SIZING: Mutex<()> = Mutex::new(());
static VALIDATION: Mutex<()> = Mutex::new(());
static PREVIEW: Mutex<()> = Mutex::new(());

#[tauri::command]
pub(crate) async fn estimate_output_size(
    app: AppHandle,
    request: SizeRequest,
) -> CommandResult<SizeEstimate> {
    if !request.id.starts_with("size-") {
        return Err("Invalid sizing identifier".into());
    }
    let registration = converters::begin_conversion(&request.id).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let slot = if request.validate_only {
            &VALIDATION
        } else {
            &SIZING
        };
        let _slot = slot.try_lock().map_err(|_| "Sizing is busy")?;
        let (done, receiver) = mpsc::channel::<()>();
        let deadline_app = app.clone();
        let id = request.id.clone();
        let deadline = std::thread::spawn(move || {
            if matches!(
                receiver.recv_timeout(Duration::from_secs(20)),
                Err(mpsc::RecvTimeoutError::Timeout)
            ) {
                converters::cancel_conversion(&id);
                deadline_app.state::<ocr::OcrState>().cancel(&id);
            }
        });
        let result =
            converters::inspection::measure(&app, request, registration).map_err(|e| e.to_string());
        drop(done);
        let _ = deadline.join();
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn preview_source_image(
    app: AppHandle,
    path: String,
) -> CommandResult<ImagePreview> {
    tauri::async_runtime::spawn_blocking(move || {
        let _slot = PREVIEW.try_lock().map_err(|_| "Preview is busy")?;
        converters::inspection::preview(&app, &path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
