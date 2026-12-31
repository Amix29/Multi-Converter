//! Content-locked native OCR, shared by startup, manual repair and lazy use.
//! No downloaded value can select a target path, endpoint, or executable.
use super::{
    files::{self, Entry},
    http,
};
use crate::engines::{RepairReport, RepairScope};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::SystemTime,
};
use tauri::{AppHandle, Manager};
#[cfg(all(test, debug_assertions))]
mod recovery_test;
mod source;
#[cfg(test)]
mod tests;

type Result<T> = std::result::Result<T, String>;
const INDEX: &str = include_str!(concat!(env!("OUT_DIR"), "/ensemble.json"));
const WORKER: &str = if cfg!(windows) {
    "mc-ocr-ensemble.exe"
} else {
    "mc-ocr-ensemble"
};
const ERROR: &str = "OCR_RUNTIME_UNVERIFIED:Multi-Converter OCR";
pub(crate) fn active() -> bool {
    !INDEX.is_empty()
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Profile {
    schema_version: u8,
    target: String,
    files: BTreeMap<String, Pin>,
    #[cfg(debug_assertions)]
    local: Option<PathBuf>,
    #[cfg(debug_assertions)]
    models: Option<PathBuf>,
}
#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Pin {
    bytes: u64,
    sha256: String,
    url: Option<String>,
    offset: Option<u64>,
    compressed: Option<u64>,
    compressed_sha256: Option<String>,
    method: Option<u8>,
}
impl Pin {
    fn entry<'a>(&'a self, name: &'a str) -> Entry<'a> {
        Entry {
            name,
            size: self.bytes,
            hash: &self.sha256,
            id: "ocr",
        }
    }
}
fn digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit())
}
fn safe_name(s: &str) -> bool {
    crate::path_safety::resource_relative(s).is_some()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-/".contains(&c))
        && !s.ends_with('.')
        && !s.starts_with('.')
        && s.split_once('/').is_none_or(|(dir, file)| {
            matches!(dir, "models" | "tess") && !file.starts_with('.') && !file.contains('/')
        })
}
impl Profile {
    fn check(&self, target: &str) -> Result<()> {
        let mut names = BTreeSet::new();
        let count = match target {
            "windows-x64" => 58,
            "macos-aarch64" => 40,
            "linux-x64" => 38,
            _ => return Err(ERROR.into()),
        };
        if self.schema_version != 1
            || self.target != target
            || self.files.len() != count
            || !self.files.contains_key(WORKER)
            || self
                .files
                .keys()
                .filter(|n| n.starts_with("models/"))
                .count()
                != 28
        {
            return Err(ERROR.into());
        }
        for (name, pin) in &self.files {
            if !safe_name(name)
                || !names.insert(name.to_ascii_lowercase())
                || !(1..=http::MAX_REQUEST).contains(&pin.bytes)
                || !digest(&pin.sha256)
            {
                return Err(ERROR.into());
            }
            if pin.url.is_some() {
                source::bounds(name, pin)?;
            } else if !cfg!(debug_assertions) || !(name == WORKER || name.starts_with("models/")) {
                return Err(ERROR.into());
            }
        }
        Ok(())
    }
}
fn profile() -> Result<&'static Profile> {
    static PARSED: OnceLock<Result<Profile>> = OnceLock::new();
    PARSED
        .get_or_init(|| {
            let p: Profile = serde_json::from_str(INDEX).map_err(|_| ERROR)?;
            p.check(crate::ocr::runtime::platform_key())?;
            Ok(p)
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn directory(path: &Path, create: bool) -> Result<()> {
    if create && !path.try_exists().map_err(|_| ERROR)? {
        match fs::create_dir(path) {
            Ok(()) => (),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
            Err(_) => return Err(ERROR.into()),
        }
    }
    let meta = path.symlink_metadata().map_err(|_| ERROR)?;
    if !meta.is_dir() {
        return Err(ERROR.into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(ERROR.into());
        }
    }
    Ok(())
}
fn check_layout(root: &Path, p: &Profile) -> Result<()> {
    for folder in ["", "tess", "models"] {
        let dir = root.join(folder);
        if !dir.try_exists().map_err(|_| ERROR)? {
            continue;
        }
        directory(&dir, false)?;
        for item in fs::read_dir(dir).map_err(|_| ERROR)? {
            let item = item.map_err(|_| ERROR)?;
            let name = item.file_name().into_string().map_err(|_| ERROR)?;
            if folder.is_empty()
                && files::temporary(&name)
                && item.file_type().is_ok_and(|t| t.is_file())
            {
                continue;
            }
            if folder.is_empty() && matches!(name.as_str(), "models" | "tess") {
                directory(&item.path(), false)?;
                continue;
            }
            let key = if folder.is_empty() {
                name
            } else {
                format!("{folder}/{name}")
            };
            if !item.file_type().is_ok_and(|t| t.is_file()) || !p.files.contains_key(&key) {
                return Err(ERROR.into());
            }
        }
    }
    Ok(())
}

#[derive(PartialEq, Eq)]
struct Stamp(u64, SystemTime);
type Cache = BTreeMap<PathBuf, Stamp>;
fn stamp(path: &Path) -> Option<Stamp> {
    let m = path.symlink_metadata().ok()?;
    m.is_file().then_some(Stamp(m.len(), m.modified().ok()?))
}
fn valid(cache: &mut Cache, dir: &Path, item: &Entry) -> bool {
    let file = dir.join(item.name);
    let Some(s) = stamp(&file) else {
        cache.remove(&file);
        return false;
    };
    if s.0 != item.size {
        return false;
    }
    if cache.get(&file) == Some(&s) {
        return true;
    }
    cache.remove(&file);
    if !files::healthy(dir, item) || stamp(&file).as_ref() != Some(&s) {
        return false;
    }
    cache.insert(file, s);
    true
}

pub(crate) struct Ready {
    pub executable: PathBuf,
    pub models: PathBuf,
    changed: bool,
    downloaded: u64,
}
struct Storage<'a> {
    root: &'a Path,
    bundle: Option<&'a Path>,
    profile: &'a Profile,
}
impl Storage<'_> {
    fn run(
        &self,
        cache: &mut Cache,
        cancel: &AtomicBool,
        mut before: Option<&mut dyn FnMut() -> Result<()>>,
    ) -> Result<Ready> {
        let p = self.profile;
        let root = self.root;
        let repair = before.is_some();
        directory(root, repair)?;
        if repair && cache.is_empty() {
            files::sweep(root);
        }
        check_layout(root, p)?;
        let mut downloaded = 0;
        let mut changed = false;
        let mut client = None;
        // A healthy signed bundle is read directly. Only a damaged model
        // directory needs a complete, verified writable view on immutable hosts.
        let models = self
            .bundle
            .filter(|dir| {
                p.files
                    .iter()
                    .filter(|(k, _)| k.starts_with("models/"))
                    .all(|(k, v)| valid(cache, dir, &v.entry(k)))
            })
            .unwrap_or(root);
        for (name, pin) in &p.files {
            if cancel.load(Ordering::Acquire) {
                return Err("OCR_CANCELLED".into());
            }
            if models != root && name.starts_with("models/") {
                continue;
            }
            let item = pin.entry(name);
            let path = root.join(name);
            // The executable itself is not a cacheable model. Verify its
            // digest even if a replacement preserved size and modified time.
            if name == WORKER {
                cache.remove(&path);
            }
            let healthy = valid(cache, root, &item);
            if healthy && (name != WORKER || source::executable(&path)) {
                continue;
            }
            if !repair {
                return Err(ERROR.into());
            }
            if let Some(restart) = before.take() {
                restart()?
            }
            changed = true;
            if !healthy {
                downloaded +=
                    source::restore(p, self.bundle, root, &item, pin, &mut client, cancel)?;
                cache.remove(&path);
                if !valid(cache, root, &item) {
                    return Err(ERROR.into());
                }
            }
            if name == WORKER {
                source::make_executable(&path)?
            }
        }
        check_layout(root, p)?;
        if cancel.load(Ordering::Acquire) {
            return Err("OCR_CANCELLED".into());
        }
        Ok(Ready {
            executable: root.join(WORKER),
            models: models.join("models"),
            changed,
            downloaded,
        })
    }
}

fn access(app: &AppHandle, repair: bool, full: bool, cancel: &AtomicBool) -> Result<Ready> {
    static CACHE: Mutex<Cache> = Mutex::new(BTreeMap::new());
    let mut cache = CACHE.lock().map_err(|_| ERROR)?;
    if full {
        cache.clear()
    }
    let p = profile()?;
    let base = app.path().app_local_data_dir().map_err(|_| ERROR)?;
    if repair {
        fs::create_dir_all(&base).map_err(|_| ERROR)?;
    }
    directory(&base, false)?;
    let parent = base.join("ocr-ensemble");
    directory(&parent, repair)?;
    // Cache across worker updates. A full pass still revalidates every
    // digest against the current binary before any resource is reused.
    let root = parent.join(if cfg!(debug_assertions) {
        format!("development-{}", p.target)
    } else {
        p.target.clone()
    });
    #[cfg(debug_assertions)]
    let bundle = p
        .local
        .clone()
        .filter(|dir| p.models.as_ref() == Some(&dir.join("models")));
    #[cfg(not(debug_assertions))]
    let bundle = Some(
        app.path()
            .resource_dir()
            .map_err(|_| ERROR)?
            .join("ocr/ensemble"),
    );
    let storage = Storage {
        root: &root,
        bundle: bundle.as_deref(),
        profile: p,
    };
    let mut restart = || {
        if let Some(state) = app.try_state::<crate::ocr::OcrState>() {
            state.retire_for_repair()?;
        }
        Ok(())
    };
    storage.run(&mut cache, cancel, repair.then_some(&mut restart))
}
pub(crate) fn ensure(app: &AppHandle, cancel: &AtomicBool) -> Result<Ready> {
    access(app, true, false, cancel)
}
pub(crate) fn available(app: &AppHandle) -> bool {
    access(app, false, false, &AtomicBool::new(false)).is_ok()
}
pub(crate) fn update(
    app: &AppHandle,
    scope: Option<RepairScope>,
    mut report: RepairReport,
) -> RepairReport {
    if active() && scope.is_none_or(|s| s == RepairScope::Reader) {
        report.selective_repair = true;
        match access(app, true, true, &AtomicBool::new(false)) {
            Ok(ready) => {
                report.downloaded_bytes += ready.downloaded;
                if ready.changed {
                    report.repaired_resources.push("ocr".into())
                }
            }
            Err(_) => report.damaged_resources.push("ocr".into()),
        }
    }
    report
}
