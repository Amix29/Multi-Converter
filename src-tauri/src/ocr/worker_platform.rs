use super::runtime;
use std::process::Command;

#[cfg(target_os = "linux")]
pub(super) fn configure_runtime_library_path(
    command: &mut Command,
    runtime: &runtime::ResolvedRuntime,
) -> Result<(), String> {
    let root = runtime
        .executable
        .parent()
        .ok_or_else(|| "OCR_RUNTIME_INVALID:Répertoire du moteur introuvable.".to_string())?;
    // The Rust worker loads its pinned libraries by absolute path. It must
    // not inherit a Paddle-specific search path from a different runtime.
    if runtime.executable.file_name().and_then(|s| s.to_str()) == Some("mc-ocr-ensemble")
        && root.join("libonnxruntime.so.1.26.0").is_file()
        && root.join("tess").is_dir()
    {
        command.env_remove("LD_LIBRARY_PATH");
        return Ok(());
    }
    let library_dir = root.join("_internal").join("paddle").join("libs");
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
