//! Windows owns the shared CRT. Never use a GitHub mirror for its setup.
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::path::Path;
use std::time::Duration;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn LoadLibraryExW(
        name: *const u16,
        file: *mut std::ffi::c_void,
        flags: u32,
    ) -> *mut std::ffi::c_void;
    fn FreeLibrary(module: *mut std::ffi::c_void) -> i32;
    fn GetSystemDirectoryW(path: *mut u16, size: u32) -> u32;
}

pub(crate) fn ready() -> bool {
    let mut system = [0u16; 512];
    // SAFETY: the buffer and its length refer to the same live array.
    let len = unsafe { GetSystemDirectoryW(system.as_mut_ptr(), system.len() as u32) } as usize;
    if len == 0 || len >= system.len() {
        return false;
    }
    [
        "msvcp140.dll",
        "msvcp140_1.dll",
        "vcruntime140.dll",
        "vcruntime140_1.dll",
    ]
    .iter()
    .all(|dll| {
        let path: Vec<u16> = system[..len]
            .iter()
            .copied()
            .chain(format!("\\{dll}").encode_utf16())
            .chain([0])
            .collect();
        // SAFETY: absolute system DLL name, terminated, dependencies restricted
        // to System32 (LOAD_LIBRARY_SEARCH_SYSTEM32). Balance every successful load.
        unsafe {
            let handle = LoadLibraryExW(path.as_ptr(), std::ptr::null_mut(), 0x800);
            !handle.is_null() && FreeLibrary(handle) != 0
        }
    })
}

#[derive(serde::Deserialize)]
struct Source {
    archive: Archive,
}
#[derive(serde::Deserialize)]
struct Archive {
    url: String,
    bytes: u64,
    sha256: String,
}

fn source() -> Archive {
    let lock: Source = serde_json::from_str(include_str!(
        "../../../tools/ocr-runtime/native-worker/microsoft-runtime-sources.json"
    ))
    .expect("compiled Microsoft source");
    lock.archive
}

fn verify(archive: &Archive, data: &[u8]) -> bool {
    data.len() as u64 == archive.bytes && format!("{:x}", Sha256::digest(data)) == archive.sha256
}

fn download(folder: &Path) -> Result<std::path::PathBuf, String> {
    let archive = source();
    if !archive
        .url
        .starts_with("https://download.visualstudio.microsoft.com/download/")
        || archive.bytes > 32 * 1024 * 1024
    {
        return Err("Invalid Microsoft source".into());
    }
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "Microsoft download unavailable")?;
    let response = client
        .get(&archive.url)
        .send()
        .map_err(|_| "Microsoft download failed")?;
    if response.status() != 200 {
        return Err("Microsoft setup unavailable".into());
    }
    let mut bytes = Vec::new();
    response
        .take(archive.bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Incomplete Microsoft setup")?;
    if !verify(&archive, &bytes) {
        return Err("Microsoft setup integrity error".into());
    }
    let path = folder.join("VC_redist.x64.exe");
    let mut file = std::fs::File::create_new(&path).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

pub(super) fn install_if_missing() -> Result<(), String> {
    static RUNNING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = RUNNING.try_lock().map_err(|_| "Setup already active")?;
    if ready() {
        return Ok(());
    }
    let dir = crate::private_temp::builder("mc-visual-cpp-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let path = download(dir.path())?;
    // Deny writes and deletion from the on-disk verification through setup exit.
    let mut file = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&path)
        .map_err(|e| e.to_string())?;
    let archive = source();
    let mut hash = Sha256::new();
    if std::io::copy(&mut file, &mut hash).map_err(|e| e.to_string())? != archive.bytes
        || format!("{:x}", hash.finalize()) != archive.sha256
    {
        return Err("Microsoft setup changed".into());
    }
    // Leave license acceptance and UAC to Microsoft's interactive installer.
    let result = std::process::Command::new(path)
        .arg("/norestart")
        .current_dir(dir.path())
        .status()
        .map_err(|e| e.to_string())?;
    if !matches!(result.code(), Some(0 | 3010)) && !ready() {
        return Err("Microsoft setup did not complete".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_wrong_size_and_changed_bytes() {
        let mut archive = source();
        assert!(
            archive
                .url
                .starts_with("https://download.visualstudio.microsoft.com/download/")
        );
        assert!(!verify(&archive, b""));
        archive.bytes = 3;
        archive.sha256 = format!("{:x}", Sha256::digest(b"abc"));
        assert!(verify(&archive, b"abc"));
        assert!(!verify(&archive, b"abd"));
        assert!(!verify(&archive, b"abcd"));
    }
    #[test]
    #[ignore = "downloads the pinned official installer, never runs it"]
    fn microsoft_download_and_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let path = download(dir.path()).unwrap();
        assert!(verify(&source(), &std::fs::read(&path).unwrap()));
        dir.close().unwrap();
        assert!(!path.exists());
    }
}
