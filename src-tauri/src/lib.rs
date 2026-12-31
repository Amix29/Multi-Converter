#[cfg(all(target_os = "macos", not(target_arch = "aarch64")))]
compile_error!("Multi-Converter supports macOS on Apple Silicon (aarch64) only.");

#[cfg(all(unix, feature = "package-webview-tests"))]
#[path = "../tests/package/webview.rs"]
mod package_proof;

mod commands;
mod converters;
mod engine_archive;
mod engine_distribution;
mod engines;
mod ocr;
mod path_safety;
mod private_temp;
mod process_support;
mod registry;
mod runtime_log;
mod window_theme;

use commands::*;

// Only the opt-in native test binary needs access to these desktop entry points.
#[cfg(feature = "native-format-tests")]
pub mod format_test_api {
    pub use crate::converters::cancel_conversion as cancel_estimate;
    pub use crate::converters::describe_file_with_app;
    pub use crate::converters::verify_lossless_for_test;
    pub use crate::engines::resolve_tool;
    pub use crate::ocr::OcrState;
    pub use crate::registry::formats;

    pub async fn convert(
        app: tauri::AppHandle,
        job: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let job = serde_json::from_value(job).map_err(|e| e.to_string())?;
        let result = crate::commands::start_conversion(app, job).await?;
        serde_json::to_value(result).map_err(|e| e.to_string())
    }

    pub async fn estimate(
        app: tauri::AppHandle,
        request: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let request = serde_json::from_value(request).map_err(|e| e.to_string())?;
        serde_json::to_value(crate::commands::estimate_output_size(app, request).await?)
            .map_err(|e| e.to_string())
    }

    pub async fn preview(app: tauri::AppHandle, path: String) -> Result<serde_json::Value, String> {
        serde_json::to_value(crate::commands::preview_source_image(app, path).await?)
            .map_err(|e| e.to_string())
    }
}

// Read the signed bundle's own artwork instead of relying on the cached
// Launch Services icon of a previously installed version. Tauri sets the
// development icon itself when running without an application bundle.
#[cfg(target_os = "macos")]
fn set_dock_icon() {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::{NSBundle, ns_string};

    let Some(main_thread) = MainThreadMarker::new() else {
        return;
    };
    let Some(path) = NSBundle::mainBundle()
        .pathForResource_ofType(Some(ns_string!("icon")), Some(ns_string!("icns")))
    else {
        return;
    };
    if let Some(icon) = NSImage::initWithContentsOfFile(NSImage::alloc(), &path) {
        let application = NSApplication::sharedApplication(main_thread);
        // SAFETY: AppKit requires a non-null NSImage on the main thread.
        unsafe { application.setApplicationIconImage(Some(&icon)) };
    }
}

pub fn run() {
    runtime_log::install_panic_hook();
    let builder = tauri::Builder::default();
    #[cfg(all(unix, feature = "package-webview-tests"))]
    let builder = builder.plugin(package_proof::plugin());
    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ocr::OcrState::default())
        .setup(|_| {
            #[cfg(target_os = "macos")]
            set_dock_icon();
            runtime_log::write("startup", "Multi-Converter starting");
            cleanup_stale_temp_output_folders();
            cleanup_stale_clipboard_folders();
            if engine_distribution::cleanup_stale_installing_dirs().is_err() {
                runtime_log::write("cleanup", "engine cleanup failed");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pick_file_paths,
            describe_paths,
            save_clipboard_files,
            pick_output_folder,
            create_temp_output_folder,
            cleanup_temp_output_folder,
            bootstrap_dependencies,
            engine_statuses,
            engines::damaged_resources,
            engines::repair_resources,
            start_conversion,
            cancel_conversion,
            estimate_output_size,
            preview_source_image,
            ocr::get_ocr_runtime_info,
            ocr::recognize_image,
            ocr::preview::preview_ocr_page,
            ocr::cancel_ocr,
            reveal_file,
            open_external_url,
            export_to_downloads,
            export_to_folder,
            export_batch_report,
            export_ocr_text,
            load_batch_recovery,
            set_batch_recovery_enabled,
            save_batch_recovery,
            clear_batch_recovery,
            window_theme::sync_window_theme,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Multi-Converter")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                use tauri::Manager;
                app.state::<ocr::OcrState>().shutdown();
                #[cfg(all(unix, not(debug_assertions)))]
                engines::integrity::portable::release_views();
                ocr::selection::clear();
            }
        });
}
