mod candidates;
mod catalog;
mod contracts;
mod health;
pub(crate) mod integrity;
#[cfg(windows)]
pub(crate) mod visual_cpp;

#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RepairReport {
    repaired_resources: Vec<String>,
    damaged_resources: Vec<String>,
    downloaded_bytes: u64,
    selective_repair: bool,
    needs_visual_cpp: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum RepairScope {
    Reader,
    Media,
    Documents,
}

#[cfg(any(test, not(debug_assertions)))]
fn selected(id: &str, scope: Option<crate::engines::RepairScope>) -> bool {
    use crate::engines::RepairScope::*;
    scope.is_none_or(|group| {
        group
            == match id {
                "ocr" | "pdfium" | "libvips" => Reader,
                "ffmpeg" | "ffprobe" => Media,
                _ => Documents,
            }
    })
}

#[cfg(any(test, all(unix, not(debug_assertions))))]
fn missing_launchers(scope: Option<RepairScope>, available: impl Fn(&str) -> bool) -> Vec<String> {
    [
        "ffmpeg",
        "ffprobe",
        "libreoffice",
        "libvips",
        "pandoc",
        "pdfium",
    ]
    .into_iter()
    .filter(|id| selected(id, scope) && !available(id))
    .map(String::from)
    .collect()
}

#[tauri::command]
pub(crate) async fn repair_resources(
    app: tauri::AppHandle,
    install_visual_cpp: Option<bool>,
    scope: Option<crate::engines::RepairScope>,
) -> Result<RepairReport, String> {
    #[cfg(any(windows, debug_assertions))]
    let _ = &app;
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || {
        if install_visual_cpp == Some(true) {
            visual_cpp::install_if_missing()?;
        }
        #[cfg(not(debug_assertions))]
        let report = integrity::repair(scope)?;
        #[cfg(debug_assertions)]
        let report = {
            let _ = scope;
            RepairReport::default()
        };
        Ok(RepairReport {
            needs_visual_cpp: !visual_cpp::ready(),
            ..report
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    {
        let _ = (install_visual_cpp, scope);
        #[cfg(debug_assertions)]
        return Ok(RepairReport::default());
        #[cfg(not(debug_assertions))]
        tauri::async_runtime::spawn_blocking(move || integrity::portable::repair(&app, scope))
            .await
            .map_err(|e| e.to_string())?
    }
}

#[tauri::command]
pub(crate) async fn damaged_resources(app: AppHandle) -> Result<Vec<String>, String> {
    #[cfg(all(unix, not(debug_assertions)))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            missing_launchers(None, |id| resolve_tool(Some(&app), id).is_some())
        })
        .await
        .map_err(|e| e.to_string())
    }
    #[cfg(any(windows, debug_assertions))]
    {
        let _ = app;
        tauri::async_runtime::spawn_blocking(integrity::damaged)
            .await
            .map_err(|e| e.to_string())?
    }
}
mod platform;
mod policy;
mod process;
mod resolution;

pub use catalog::tool_label;
// Preserve the pre-refactor domain facade for crate-local consumers and characterization tests.
#[allow(unused_imports)]
pub use contracts::{
    DependencyBootstrap, DependencyCheck, EngineMode, EngineSelection, EngineState, ToolStatus,
};
#[allow(unused_imports)]
pub use health::{bootstrap_dependencies, tool_statuses};
pub use policy::select_engine;
pub(crate) use policy::{EngineChecks, decorate_target};
#[allow(unused_imports)]
pub(crate) use process::smoke_test_external_path;
pub use resolution::resolve_tool;

use crate::engine_distribution;
use std::env;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const FFMPEG_REQUIRED_VERSION: &str = "8.1.1";

pub(crate) fn tool_env_root() -> Result<PathBuf, String> {
    dirs::data_local_dir()
        .map(|path| path.join("Multi-Converter").join("tool-env"))
        .ok_or_else(|| "Dossier local de l'application introuvable.".to_string())
}

pub(crate) fn internet_available() -> bool {
    engine_distribution::https_url_available("https://github.com/")
        || engine_distribution::https_url_available("https://www.microsoft.com/")
}

fn bundled_binary(app: Option<&AppHandle>, stem: &str) -> Option<PathBuf> {
    let binary_name = binary_name(stem);
    let universal_binary_name = universal_binary_name(stem);
    let sidecar_name = if cfg!(target_os = "windows") {
        format!("{stem}.exe")
    } else {
        stem.to_string()
    };
    if let Ok(current_exe) = env::current_exe()
        && let Some(exe_dir) = current_exe.parent()
    {
        for candidate in [
            exe_dir.join(&sidecar_name),
            exe_dir.join(&universal_binary_name),
            exe_dir.join(&binary_name),
        ] {
            if engine_distribution::usable_launcher(&candidate) {
                return Some(candidate);
            }
        }
    }
    if let Some(app) = app
        && let Ok(resource_dir) = app.path().resource_dir()
    {
        for candidate in [
            resource_dir.join(&sidecar_name),
            resource_dir.join(&universal_binary_name),
            resource_dir.join(&binary_name),
            resource_dir.join("binaries").join(&universal_binary_name),
            resource_dir.join("binaries").join(&binary_name),
        ] {
            if engine_distribution::usable_launcher(&candidate) {
                return Some(candidate);
            }
        }
    }
    if !cfg!(debug_assertions) {
        return None;
    }
    let manifest_binaries_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
    [
        manifest_binaries_dir.join(&universal_binary_name),
        manifest_binaries_dir.join(binary_name),
    ]
    .into_iter()
    .find(|candidate| engine_distribution::usable_launcher(candidate))
}

fn binary_name(stem: &str) -> String {
    binary_name_for(stem, env::consts::OS, env::consts::ARCH)
}

fn binary_name_for(stem: &str, os: &str, arch: &str) -> String {
    platform::binary_name_for(stem, os, arch)
}

fn universal_binary_name(stem: &str) -> String {
    universal_binary_name_for(stem, env::consts::OS, env::consts::ARCH)
}

fn universal_binary_name_for(stem: &str, os: &str, arch: &str) -> String {
    platform::universal_binary_name_for(stem, os, arch)
}

#[cfg(test)]
mod tests;
