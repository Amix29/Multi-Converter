//! Content-locked repairs outside signed .app bundles and read-only AppImages.
use super::{Entry, healthy, replace};
use std::path::Path;

pub(crate) fn restore_file(
    target: &Path,
    name: &str,
    size: u64,
    hash: &str,
    source: impl std::io::Read,
    require_exec: bool,
) -> Result<bool, String> {
    let item = Entry {
        id: "ocr",
        name,
        size,
        hash,
    };
    #[cfg(unix)]
    let executable = {
        use std::os::unix::fs::PermissionsExt;
        !require_exec
            || target
                .join(name)
                .symlink_metadata()
                .is_ok_and(|m| m.permissions().mode() & 0o100 != 0)
    };
    #[cfg(not(unix))]
    let executable = !require_exec;
    if executable && healthy(target, &item) {
        return Ok(false);
    }
    replace(target, &item, source).map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(all(unix, not(debug_assertions)))]
pub(crate) fn repair(
    app: &tauri::AppHandle,
    scope: Option<crate::engines::RepairScope>,
) -> Result<super::RepairReport, String> {
    use tauri::Manager;
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|e| e.to_string())?;
    let mut report = super::RepairReport {
        selective_repair: true,
        damaged_resources: crate::engines::missing_launchers(scope, |id| {
            crate::engines::resolve_tool(Some(app), id).is_some()
        }),
        ..Default::default()
    };
    if !super::ensemble::active()
        && scope.is_none_or(|value| value == crate::engines::RepairScope::Reader)
    {
        let root = app
            .path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("ocr");
        match crate::ocr::runtime::repair_cached(app, &root) {
            Ok(true) => {
                crate::ocr::runtime::invalidate();
                report.repaired_resources.push("ocr".into());
            }
            Ok(false) => {}
            Err(_) => report.damaged_resources.push("ocr".into()),
        }
    }
    Ok(report)
}
