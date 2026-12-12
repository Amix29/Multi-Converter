//! Only compiled-in paths and digests can authorize an installed file replacement.
#[cfg(any(test, all(windows, not(debug_assertions))))]
use super::RepairReport;
#[cfg(any(test, all(windows, not(debug_assertions))))]
mod reserve;
#[cfg(any(test, all(windows, not(debug_assertions))))]
use reserve::*;

#[cfg(all(windows, not(debug_assertions)))]
const INVENTORY: &str = include_str!(concat!(env!("OUT_DIR"), "/installed.tsv"));

#[cfg(all(windows, not(debug_assertions)))]
fn root() -> Result<std::path::PathBuf, String> {
    std::env::current_exe()
        .and_then(|path| path.canonicalize())
        .map_err(|e| e.to_string())?
        .parent()
        .map(|p| p.to_owned())
        .ok_or("Missing application directory".into())
}
#[cfg(all(windows, not(debug_assertions)))]
pub(crate) fn prepare_repair() -> Result<(), String> {
    seed(&root()?, INVENTORY).map_err(|e| e.to_string())
}
#[cfg(all(windows, not(debug_assertions)))]
pub(super) fn repair() -> Result<RepairReport, String> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|e| e.to_string())?;
    maintain(&root()?, INVENTORY, true)
}
#[cfg(all(windows, not(debug_assertions)))]
pub(super) fn damaged() -> Result<Vec<String>, String> {
    inspect(&root()?, INVENTORY)
}
#[cfg(not(all(windows, not(debug_assertions))))]
pub(super) fn damaged() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

#[cfg(any(test, all(windows, not(debug_assertions))))]
fn inspect(root: &std::path::Path, manifest: &str) -> Result<Vec<String>, String> {
    Ok(maintain(root, manifest, false)?.damaged_resources)
}

#[cfg(test)]
mod tests {
    #[test]
    fn restores_only_known_content_and_rejects_bad_backup() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        let rows = format!("ffmpeg.exe\t3\t{hash}\nocr/model\t3\t{hash}");
        std::fs::create_dir(root.join("ocr")).unwrap();
        std::fs::write(root.join("ocr/model"), b"abc").unwrap();
        std::fs::write(root.join("ffmpeg.exe"), b"abc").unwrap();
        super::seed(root, &rows).unwrap();
        std::fs::rename(root.join("ocr"), root.join("moved")).unwrap();
        std::fs::write(root.join("ffmpeg.exe"), b"abcx").unwrap();
        let result = super::maintain(root, &rows, true).unwrap();
        assert_eq!(result.repaired_resources, ["ffmpeg", "ocr"]);
        assert_eq!(std::fs::read(root.join("ocr/model")).unwrap(), b"abc");
        assert_eq!(std::fs::read(root.join("ffmpeg.exe")).unwrap(), b"abc");
        assert!(
            super::maintain(root, &rows, true)
                .unwrap()
                .repaired_resources
                .is_empty()
        );
        std::fs::write(root.join("uninstall.exe"), b"fixture").unwrap();
        let cache = root.join("mc-recovery.bin");
        let good = std::fs::read(&cache).unwrap();
        let mut damaged = good.clone();
        damaged[40] ^= 1;
        std::fs::write(&cache, damaged).unwrap();
        assert!(
            !super::maintain(root, &rows, true)
                .unwrap()
                .recovery_unavailable
        );
        assert_eq!(std::fs::read(&cache).unwrap(), good);
        std::fs::write(root.join("mc-recovery.bin"), b"bad").unwrap();
        std::fs::write(root.join("ocr/model"), b"xyz").unwrap();
        let result = super::maintain(root, &rows, true).unwrap();
        assert_eq!(result.damaged_resources, ["ocr"]);
        assert_eq!(std::fs::read(root.join("ocr/model")).unwrap(), b"xyz");
    }
    #[test]
    fn detects_missing_and_same_size_damage_and_recovers() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let dll = root.join("engines/pdfium/test.dll");
        std::fs::create_dir_all(dll.parent().unwrap()).unwrap();
        let hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        let rows = format!(
            "ffmpeg.exe\t3\t{hash}\nengines/pdfium/test.dll\t3\t{hash}\nocr/model\t3\t{hash}"
        );
        std::fs::write(&dll, b"abd").unwrap();
        assert_eq!(
            super::inspect(root, &rows).unwrap(),
            ["ffmpeg", "ocr", "pdfium"]
        );
        std::fs::write(&dll, b"abc").unwrap();
        std::fs::write(root.join("ffmpeg.exe"), b"abc").unwrap();
        std::fs::create_dir(root.join("ocr")).unwrap();
        std::fs::write(root.join("ocr/model"), b"abc").unwrap();
        assert!(super::inspect(root, &rows).unwrap().is_empty());
    }
}
