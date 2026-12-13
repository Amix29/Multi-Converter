//! Remove only byte-identical, superseded files from the pinned Office distribution.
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
