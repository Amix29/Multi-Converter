//! Remove only byte-identical, superseded files from pinned distributions.
use super::same_installed_file;
use std::collections::BTreeSet;
use std::fs::{self, OpenOptions};
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, RawHandle};
use std::path::Path;

#[link(name = "crypt32")]
extern "system" {
    fn CryptHashCertificate2(
        algorithm: *const u16,
        flags: u32,
        reserved: usize,
        input: *const u8,
        size: u32,
        hash: *mut u8,
        len: *mut u32,
    ) -> i32;
}
#[link(name = "kernel32")]
extern "system" {
    fn SetFileInformationByHandle(handle: RawHandle, class: u32, info: *const u8, size: u32)
        -> i32;
}

fn retire_one(path: &Path, size: u64, expected: &str) -> bool {
    use std::os::windows::fs::MetadataExt;
    const DELETE: u32 = 0x10000;
    const GENERIC_READ: u32 = 0x80000000;
    let Ok(mut file) = OpenOptions::new()
        .access_mode(GENERIC_READ | DELETE)
        .share_mode(0)
        .custom_flags(super::OPEN_REPARSE_POINT)
        .open(path)
    else {
        return false;
    };
    let Ok(meta) = file.metadata() else {
        return false;
    };
    if meta.file_attributes() & super::REPARSE_POINT != 0
        || meta.len() != size
        || size > 128 * 1024 * 1024
        || !same_installed_file(&file, path)
    {
        return false;
    }
    let mut bytes = Vec::with_capacity(size as usize);
    if file.read_to_end(&mut bytes).ok() != Some(size as usize) {
        return false;
    }
    let mut hash = [0u8; 32];
    let mut len = 32;
    let algorithm: Vec<u16> = "SHA256\0".encode_utf16().collect();
    let ok = unsafe {
        CryptHashCertificate2(
            algorithm.as_ptr(),
            0,
            0,
            bytes.as_ptr(),
            size as u32,
            hash.as_mut_ptr(),
            &mut len,
        )
    };
    if ok == 0
        || len != 32
        || hash.iter().map(|b| format!("{b:02x}")).collect::<String>() != expected
    {
        return false;
    }
    // FileDispositionInfo acts on the exact file we read, with no path re-open.
    unsafe { SetFileInformationByHandle(file.as_raw_handle(), 4, &1, 1) != 0 }
}

// An in-place NSIS upgrade copies the new worker over the old one. Its
// versioned Rust notices otherwise remain inside the strictly verified tree.
// Both pinned serde_json versions shipped these exact notice bytes.
pub(super) fn retire_ocr_notices(root: &Path) {
    const RUNTIME: &str = "ocr/native-v1/runtime/windows-x64";
    const NOTICES: [(&str, u64, &str); 2] = [
        (
            "LICENSE-APACHE",
            9723,
            "62c7a1e35f56406896d7aa7ca52d0cc0d272ac022b5d2796e7d6905db8a3636a",
        ),
        (
            "LICENSE-MIT",
            1023,
            "23f18e03dc49df91622fe2a76176497404e46ced8a715d9d2b67a7446571cca3",
        ),
    ];
    let packaged = |name: &str| {
        super::MANIFEST
            .lines()
            .any(|p| p.eq_ignore_ascii_case(name))
    };
    if !packaged(&format!("{RUNTIME}/runtime-manifest.json")) {
        return;
    }
    for version in ["1.0.154", "1.0.157"] {
        let relative = format!("{RUNTIME}/licenses/rust/serde_json-{version}");
        let dir = root.join(relative.replace('/', "\\"));
        let mut removed = false;
        for (name, size, hash) in NOTICES {
            if !packaged(&format!("{relative}/{name}")) {
                removed |= retire_one(&dir.join(name), size, hash);
            }
        }
        if removed && dir.canonicalize().is_ok_and(|p| p == dir) {
            let _ = fs::remove_dir(dir); // Only when empty. Never recurse.
        }
    }
}

pub(super) fn retire(root: &Path) {
    let base = root.join(r"engines\libreoffice\compatible");
    let mut dirs = BTreeSet::new();
    for row in include_str!(env!("MC_LEGACY_OFFICE")).lines() {
        let mut fields = row.split('\t');
        let (Some(hash), Some(size), Some(name)) = (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        let path = base.join(name.replace('/', "\\"));
        if size.parse().is_ok_and(|size| retire_one(&path, size, hash)) {
            for dir in path.ancestors().skip(1).take_while(|d| *d != base) {
                dirs.insert(dir.to_owned());
            }
        }
    }
    for dir in dirs.into_iter().rev() {
        if dir.canonicalize().is_ok_and(|p| p == dir) {
            let _ = fs::remove_dir(dir); // Only empty directories.
        }
    }
}
