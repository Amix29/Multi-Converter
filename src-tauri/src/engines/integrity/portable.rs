//! Content-locked repairs outside signed .app bundles and read-only AppImages.
use super::{Entry, healthy, http, replace};
use flate2::read::DeflateDecoder;
use serde::Deserialize;
use std::path::{Path, PathBuf};

#[derive(Deserialize)]
struct Index {
    sha256: String,
    entries: Vec<Segment>,
}

#[derive(Deserialize)]
struct Segment {
    path: String,
    bytes: u64,
    sha256: String,
    offset: u64,
    compressed: u64,
}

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

fn model_index() -> Index {
    serde_json::from_str(include_str!(
        "../../../../tools/ocr-runtime/repair-model-index.json"
    ))
    .expect("compiled model repair index")
}

impl Index {
    fn model_url(&self) -> String {
        format!(
            "https://github.com/Amix29/Multi-Converter/releases/download/repair-ocr-{}/paddle-fp32.zip",
            &self.sha256[..24]
        )
    }
}

impl Segment {
    fn entry(&self) -> Entry<'_> {
        Entry {
            id: "ocr",
            name: &self.path,
            size: self.bytes,
            hash: &self.sha256,
        }
    }

    fn restore(&self, cache: &Path, url: &str) -> Result<u64, String> {
        let end = self
            .offset
            .checked_add(self.compressed)
            .ok_or("Invalid repair bounds")?;
        let data = http::fetch(&http::client(false)?, url, self.offset, end)?;
        replace(cache, &self.entry(), DeflateDecoder::new(&data[..])).map_err(|e| e.to_string())?;
        Ok(data.len() as u64)
    }
}

fn resolve_models(
    original: &Path,
    cache: &Path,
    index: &Index,
    downloaded: &mut u64,
) -> Result<Vec<(PathBuf, PathBuf)>, String> {
    let mut resolved = Vec::new();
    for segment in &index.entries {
        if healthy(original, &segment.entry()) {
            continue;
        }
        std::fs::create_dir_all(cache).map_err(|e| e.to_string())?;
        if !cache.symlink_metadata().is_ok_and(|m| m.is_dir()) {
            return Err("Invalid model cache".into());
        }
        if !healthy(cache, &segment.entry()) {
            *downloaded += segment.restore(cache, &index.model_url())?;
        }
        resolved.push((PathBuf::from(&segment.path), cache.join(&segment.path)));
    }
    Ok(resolved)
}

#[cfg(unix)]
mod view {
    use super::*;
    use std::{collections::HashMap, fs, io, sync::Mutex};
    struct View {
        folder: tempfile::TempDir,
        links: HashMap<PathBuf, PathBuf>,
    }
    // Existing readers may still be using an older view during a manual retry.
    static VIEWS: Mutex<Vec<View>> = Mutex::new(Vec::new());
    pub(crate) fn release_views() {
        if let Ok(mut views) = VIEWS.lock() {
            views.clear();
        }
    }
    pub(crate) fn models(original: PathBuf) -> PathBuf {
        VIEWS
            .lock()
            .ok()
            .and_then(|v| v.last().map(|view| view.folder.path().to_owned()))
            .unwrap_or(original)
    }
    pub(crate) fn trusted_link(root: &Path, path: &Path) -> bool {
        VIEWS.lock().is_ok_and(|views| {
            views.iter().any(|view| {
                root == view.folder.path()
                    && view.links.get(path).is_some_and(|target| {
                        fs::read_link(path).is_ok_and(|actual| actual == *target)
                            && target.symlink_metadata().is_ok_and(|m| m.is_file())
                    })
            })
        })
    }
    pub(super) fn mount(
        original: &Path,
        index: &Index,
        replacements: Vec<(PathBuf, PathBuf)>,
    ) -> io::Result<()> {
        let mut views = VIEWS
            .lock()
            .map_err(|_| io::Error::other("Model view busy"))?;
        if replacements.is_empty() && views.is_empty() {
            return Ok(());
        }
        let replacements: HashMap<_, _> = replacements.into_iter().collect();
        let folder = crate::private_temp::builder("mc-ocr-view-").tempdir()?;
        let mut links = HashMap::new();
        for segment in &index.entries {
            let path = Path::new(&segment.path);
            let link = folder.path().join(path);
            let source = replacements
                .get(path)
                .cloned()
                .unwrap_or_else(|| original.join(path));
            fs::create_dir_all(link.parent().unwrap())?;
            std::os::unix::fs::symlink(&source, &link)?;
            links.insert(link, source);
        }
        views.push(View { folder, links });
        Ok(())
    }
}

#[cfg(unix)]
pub(crate) use view::{models, release_views, trusted_link};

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
        let index = model_index();
        let cache = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join(format!("models-{}", index.sha256));
        let original = root.join("models");
        let result = resolve_models(&original, &cache, &index, &mut report.downloaded_bytes)
            .and_then(|entries| {
                let repaired = !entries.is_empty();
                view::mount(&original, &index, entries).map_err(|e| e.to_string())?;
                crate::ocr::runtime::repair_cached(app, &root).map(|fixed| fixed || repaired)
            });
        match result {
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pinned_model_index_uses_unique_bounded_ranges() {
        let index = model_index();
        let mut names = std::collections::HashSet::new();
        let mut end = 0;
        assert_eq!(index.entries.len(), 22);
        for item in &index.entries {
            assert!(names.insert(&item.path));
            assert!(crate::path_safety::archive_relative(item.path.as_bytes(), false).is_some());
            assert!(item.offset >= end && item.compressed <= http::MAX_REQUEST);
            end = item.offset + item.compressed;
        }
    }
    #[test]
    #[ignore = "verifies actual compressed bytes from the public model release"]
    fn public_model_range_and_local_reuse() {
        let mut index = model_index();
        index
            .entries
            .retain(|e| e.path == "text-recognition/inference.yml");
        assert_eq!(index.entries.len(), 1);
        let source = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        let mut bytes = 0;
        let started = std::time::Instant::now();
        resolve_models(source.path(), cache.path(), &index, &mut bytes).unwrap();
        let elapsed = started.elapsed();
        println!("OCR model missing: {elapsed:?}");
        assert!(elapsed <= std::time::Duration::from_secs(30));
        assert_eq!(bytes, index.entries[0].compressed);
        assert!(healthy(cache.path(), &index.entries[0].entry()));
        let cached = cache.path().join(&index.entries[0].path);
        let mut bad = std::fs::read(&cached).unwrap();
        bad[0] ^= 1;
        std::fs::write(&cached, &bad).unwrap();
        let original = source.path().join(&index.entries[0].path);
        std::fs::create_dir_all(original.parent().unwrap()).unwrap();
        std::fs::write(&original, &bad).unwrap();
        let mut retry = 0;
        let started = std::time::Instant::now();
        resolve_models(source.path(), cache.path(), &index, &mut retry).unwrap();
        let elapsed = started.elapsed();
        println!("OCR model corrupt: {elapsed:?}");
        assert!(elapsed <= std::time::Duration::from_secs(30));
        assert_eq!(retry, index.entries[0].compressed);
        assert!(healthy(cache.path(), &index.entries[0].entry()));
        assert_eq!(
            std::fs::read(&original).unwrap(),
            bad,
            "the bundle must remain untouched"
        );
        let started = std::time::Instant::now();
        resolve_models(source.path(), cache.path(), &index, &mut bytes).unwrap();
        let elapsed = started.elapsed();
        println!("OCR model cached: {elapsed:?}");
        assert!(elapsed <= std::time::Duration::from_secs(1));
        assert_eq!(bytes, index.entries[0].compressed);
        #[cfg(unix)]
        {
            let links = resolve_models(source.path(), cache.path(), &index, &mut bytes).unwrap();
            view::mount(source.path(), &index, links).unwrap();
            let root = models(source.path().to_owned());
            assert!(trusted_link(&root, &root.join(&index.entries[0].path)));
            release_views();
        }
    }
}
