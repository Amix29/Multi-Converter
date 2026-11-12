use super::runtime;
use std::process::Command;

#[cfg(target_os = "linux")]
pub(super) fn configure_runtime_library_path(
    command: &mut Command,
    runtime: &runtime::ResolvedRuntime,
) -> Result<(), String> {
    let library_dir = runtime
        .executable
        .parent()
        .ok_or_else(|| "OCR_RUNTIME_INVALID:Répertoire du moteur introuvable.".to_string())?
        .join("_internal")
        .join("paddle")
        .join("libs");
    if !library_dir.is_dir() {
        return Err("OCR_RUNTIME_INVALID:Bibliothèques Paddle absentes.".to_string());
    }
    command.env("LD_LIBRARY_PATH", library_dir);
    Ok(())
}

#[cfg(not(target_os = "linux"))]
pub(super) fn configure_runtime_library_path(
    _command: &mut Command,
    _runtime: &runtime::ResolvedRuntime,
) -> Result<(), String> {
    Ok(())
}
