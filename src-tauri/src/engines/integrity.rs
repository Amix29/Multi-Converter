//! Only compiled-in paths and digests can authorize an installed file replacement.
#[cfg(any(all(windows, test), not(debug_assertions)))]
use super::RepairReport;
#[cfg(all(windows, any(test, not(debug_assertions))))]
mod download;
pub(crate) mod ensemble;
#[cfg_attr(all(debug_assertions, not(test)), allow(dead_code))]
mod files;
mod http;
#[cfg(any(test, all(unix, not(debug_assertions))))]
pub(crate) mod portable;
#[cfg(windows)]
#[path = "../../../tools/windows-footprint/storage.rs"]
mod storage;
#[cfg(any(test, not(debug_assertions)))]
use files::*;

#[cfg(all(windows, not(debug_assertions)))]
static BLOCKED: std::sync::RwLock<Vec<String>> = std::sync::RwLock::new(Vec::new());
#[cfg(all(windows, not(debug_assertions)))]
pub(super) fn blocked(id: &str) -> bool {
    BLOCKED
        .read()
        .map(|ids| ids.iter().any(|name| name == id))
        .unwrap_or(true)
}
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
// A WebView reload can start a reader check before the previous document
// scan ends. Serialize overlapping resources only. A full check takes every
// lock in a fixed order, starting with the slowest group.
#[cfg(all(windows, any(test, not(debug_assertions))))]
fn lock_groups(
    scope: Option<crate::engines::RepairScope>,
) -> Result<Vec<std::sync::MutexGuard<'static, ()>>, String> {
    use crate::engines::RepairScope::*;
    static LOCKS: [std::sync::Mutex<()>; 3] = [const { std::sync::Mutex::new(()) }; 3];
    [Documents, Media, Reader]
        .into_iter()
        .zip(&LOCKS)
        .filter(|(group, _)| scope.is_none_or(|value| value == *group))
        .map(|(_, lock)| lock.lock().map_err(|e| e.to_string()))
        .collect()
}

#[cfg(all(windows, test))]
#[test]
fn distinct_resource_groups_do_not_block_each_other() {
    use crate::engines::RepairScope::*;
    let documents = lock_groups(Some(Documents)).unwrap();
    let media = lock_groups(Some(Media)).unwrap();
    let reader = lock_groups(Some(Reader)).unwrap();
    assert_eq!(documents.len() + media.len() + reader.len(), 3);
    drop((documents, media, reader));
    assert_eq!(lock_groups(None).unwrap().len(), 3);
}

#[cfg(all(windows, not(debug_assertions)))]
pub(super) fn repair(scope: Option<crate::engines::RepairScope>) -> Result<RepairReport, String> {
    let _guards = lock_groups(scope)?;
    let root = root()?;
    files::sweep(&root);
    let report = download::repair(&root, INVENTORY, scope)?;
    download::update_blocked(scope, report.damaged_resources.iter().cloned())?;
    Ok(report)
}
#[cfg(all(windows, not(debug_assertions)))]
pub(super) fn damaged() -> Result<Vec<String>, String> {
    inspect(&root()?, INVENTORY, ensemble::active())
}
#[cfg(debug_assertions)]
pub(super) fn damaged() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

#[cfg(any(test, all(windows, not(debug_assertions))))]
fn inspect(root: &std::path::Path, manifest: &str, native: bool) -> Result<Vec<String>, String> {
    let mut failed = std::collections::BTreeSet::new();
    for row in manifest.lines() {
        let item = entry(row).map_err(|e| e.to_string())?;
        if item.id == "ocr" && native {
            continue;
        }
        if !failed.contains(item.id) && !healthy(root, &item) {
            failed.insert(item.id.to_string());
        }
    }
    Ok(failed.into_iter().collect())
}

#[cfg(test)]
mod tests {
    #[test]
    fn rejects_incomplete_and_corrupt_data_without_publishing() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let item = super::entry(
            "ocr/m/model\t3\tba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        )
        .unwrap();
        super::replace(root, &item, &b"abc"[..]).unwrap();
        for bad in [&b"ab"[..], &b"abd"[..], &b"abcd"[..]] {
            assert!(super::replace(root, &item, bad).is_err());
            assert!(super::healthy(root, &item));
        }
        assert_eq!(std::fs::read_dir(root.join("ocr/m")).unwrap().count(), 1);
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
            super::inspect(root, &rows, false).unwrap(),
            ["ffmpeg", "ocr", "pdfium"]
        );
        std::fs::write(&dll, b"abc").unwrap();
        std::fs::write(root.join("ffmpeg.exe"), b"abc").unwrap();
        std::fs::create_dir(root.join("ocr")).unwrap();
        std::fs::write(root.join("ocr/model"), b"abc").unwrap();
        assert!(super::inspect(root, &rows, false).unwrap().is_empty());
    }
}
