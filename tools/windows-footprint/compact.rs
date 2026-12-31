//! Installer-only cleanup and storage optimization.
use std::{fs, io, path::PathBuf};
mod storage;
use storage::*;
mod legacy;
const MANIFEST: &str = include_str!(env!("MC_INSTALL_MANIFEST"));

fn optimize(root: PathBuf) -> io::Result<()> {
    let root = root.canonicalize()?;
    // A best-effort compression failure must not block OCR upgrade cleanup.
    legacy::retire_ocr_notices(&root);
    let mut stored = 0u64;

    for relative in MANIFEST.lines() {
        let path = root.join(relative);
        let meta = fs::symlink_metadata(&path)?;
        if !meta.is_file() {
            return Err(io::Error::other("expected installed regular file"));
        }
        let before = stored_bytes(&path)?;
        if meta.len() >= MIN_BYTES && before >= meta.len() && !meta.permissions().readonly() {
            let _ = compress(&path); // Locked files and unsupported volumes retain their original allocation.
        }
        stored += stored_bytes(&path)?;
    }
    legacy::retire(&root);
    // NSIS uses stdout for the measured Installed Apps estimate in KiB.
    print!("{}", stored.div_ceil(1024));

    Ok(())
}

fn main() -> io::Result<()> {
    let root = std::env::args_os()
        .nth(1)
        .ok_or_else(|| io::Error::other("missing install directory"))?;
    optimize(PathBuf::from(root))
}
