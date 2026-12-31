//! Tesseract 5 C ABI. Engine handles own a reference to the loaded library.
//! Recognition uses only checked, in-memory traineddata and grayscale pixels.
use crate::models::{self, Pin};
use anyhow::{Context, Result, ensure};
use image::GrayImage;
use libloading::Library;
use std::{
    ffi::{CStr, c_char, c_int, c_void},
    fs,
    path::Path,
    ptr::{self, NonNull},
    sync::Arc,
};

#[cfg(windows)]
fn library(dir: &Path) -> Result<Library> {
    use libloading::os::windows::{
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32, Library as WinLibrary,
    };
    use std::{
        collections::BTreeMap,
        os::windows::fs::{MetadataExt, OpenOptionsExt},
    };
    let pins: BTreeMap<String, Pin> =
        serde_json::from_str(include_str!("../../tess-windows.json"))?;
    let dll = pins
        .keys()
        .find(|f| f.starts_with("tesseract"))
        .context("Missing Tesseract DLL pin")?;
    ensure!(
        fs::symlink_metadata(dir)?.file_attributes() & 0x400 == 0,
        "Unexpected Tesseract junction"
    );
    for item in fs::read_dir(dir)? {
        let name = item?.file_name();
        ensure!(
            name.to_str().is_some_and(|s| pins.contains_key(s)),
            "Unregistered dependency in OCR directory"
        );
    }
    // Hold each DLL read-only while verifying and loading the dependency set.
    let mut held = Vec::with_capacity(pins.len());
    for (name, pin) in &pins {
        let path = dir.join(name);
        let file = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&path)?;
        held.push(file);
        models::checked(&path, pin)?;
    }
    let flags = LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32;
    // SAFETY: the entire directory is pinned, and the loader cannot search
    // the current directory or PATH for missing libraries.
    let loaded = unsafe { WinLibrary::load_with_flags(dir.join(dll), flags) }?;
    Ok(loaded.into())
}

#[cfg(not(windows))]
fn library(dir: &Path) -> Result<Library> {
    use std::collections::BTreeMap;
    // No Python extension is loaded. These ELF SONAMEs and their $ORIGIN
    // dependencies match tesserocr 2.13.0 cp311 manylinux x86_64 RECORD.
    #[cfg(target_os = "linux")]
    let pins: BTreeMap<String, Pin> = serde_json::from_str(include_str!("tess-linux.json"))?;
    #[cfg(target_os = "macos")]
    let pins: BTreeMap<String, Pin> = serde_json::from_str(include_str!("tess-macos.json"))?;
    let name = pins
        .keys()
        .find(|f| f.starts_with("libtesseract"))
        .context("Missing Tesseract pin")?;
    for f in fs::read_dir(dir)? {
        ensure!(
            f?.file_name()
                .to_str()
                .is_some_and(|s| pins.contains_key(s)),
            "Unknown bundled Tesseract dependency"
        );
    }
    for (file, pin) in &pins {
        ensure!(
            Path::new(file)
                .file_name()
                .is_some_and(|name| name == file.as_str()),
            "Invalid Tesseract library path"
        );
        models::checked(&dir.join(file), pin)?;
    }
    // SAFETY: the caller passes the absolute directory adjacent to the
    // executable. Only the pinned host library and system dependencies load.
    Ok(unsafe { Library::new(dir.join(name)) }?)
}

type Handle = *mut c_void;
type Init5 = unsafe extern "C" fn(
    Handle,
    *const c_char,
    c_int,
    *const c_char,
    c_int,
    *mut *mut c_char,
    c_int,
    *mut *mut c_char,
    *mut *mut c_char,
    usize,
    c_int,
) -> c_int;

// Signatures from tesseract/include/tesseract/capi.h. The DLL stays loaded
// until every handle created with its functions has been released.
pub(super) struct Api {
    create: unsafe extern "C" fn() -> Handle,
    delete: unsafe extern "C" fn(Handle),
    init: Init5,
    variable: unsafe extern "C" fn(Handle, *const c_char, *const c_char) -> c_int,
    set_mode: unsafe extern "C" fn(Handle, c_int),
    set_image: unsafe extern "C" fn(Handle, *const u8, c_int, c_int, c_int, c_int),
    run: unsafe extern "C" fn(Handle, *mut c_void) -> c_int,
    get_text: unsafe extern "C" fn(Handle) -> *mut c_char,
    delete_text: unsafe extern "C" fn(*mut c_char),
    confidence: unsafe extern "C" fn(Handle) -> c_int,
    clear: unsafe extern "C" fn(Handle),
    _owner: Library,
}

impl Api {
    pub(super) fn load(dir: &Path) -> Result<Arc<Self>> {
        ensure!(
            dir.is_absolute() && fs::symlink_metadata(dir)?.is_dir(),
            "Invalid OCR library directory"
        );
        let lib = library(dir)?;
        // SAFETY: every symbol below matches the pinned Tesseract 5 C API.
        let api = unsafe {
            Self {
                create: *lib.get(c"TessBaseAPICreate")?,
                delete: *lib.get(c"TessBaseAPIDelete")?,
                init: *lib.get(c"TessBaseAPIInit5")?,
                variable: *lib.get(c"TessBaseAPISetVariable")?,
                set_mode: *lib.get(c"TessBaseAPISetPageSegMode")?,
                set_image: *lib.get(c"TessBaseAPISetImage")?,
                run: *lib.get(c"TessBaseAPIRecognize")?,
                get_text: *lib.get(c"TessBaseAPIGetUTF8Text")?,
                delete_text: *lib.get(c"TessDeleteText")?,
                confidence: *lib.get(c"TessBaseAPIMeanTextConf")?,
                clear: *lib.get(c"TessBaseAPIClear")?,
                _owner: lib,
            }
        };
        Ok(Arc::new(api))
    }
}

pub(super) struct Reader {
    handle: NonNull<c_void>,
    api: Arc<Api>,
}

// SAFETY: a reader owns one Tesseract instance. It cannot be shared. Only
// independent, completely initialized instances run on different workers.
unsafe impl Send for Reader {}

impl Drop for Reader {
    fn drop(&mut self) {
        // SAFETY: this handle was allocated by create and is freed exactly once.
        unsafe {
            (self.api.delete)(self.handle.as_ptr());
        }
    }
}

impl Reader {
    pub(super) fn load(api: &Arc<Api>, root: &Path, language: &CStr) -> Result<Self> {
        let data = models::weight(root, &format!("{}.traineddata", language.to_str()?))?;
        let size = c_int::try_from(data.len())?;
        // SAFETY: Init5 consumes the checked in-memory data synchronously.
        // No filesystem data paths, optional configs or variable arrays.
        unsafe {
            let handle = NonNull::new((api.create)()).context("Tesseract allocation failed")?;
            let result = Self {
                handle,
                api: Arc::clone(api),
            };
            let h = handle.as_ptr();
            let none = ptr::null_mut();
            let status = (api.init)(
                h,
                data.as_ptr().cast(),
                size,
                language.as_ptr(),
                1,
                none,
                0,
                none,
                none,
                0,
                0,
            );
            ensure!(status == 0, "Tesseract language initialization failed");
            for (key, value) in [
                (c"classify_enable_learning", c"0"),
                (c"preserve_interword_spaces", c"1"),
            ] {
                ensure!(
                    (api.variable)(h, key.as_ptr(), value.as_ptr()) != 0,
                    "Unsupported Tesseract option"
                );
            }
            Ok(result)
        }
    }

    pub(super) fn read(&mut self, img: &GrayImage, raw: bool) -> Result<(String, u8)> {
        let width = c_int::try_from(img.width())?;
        let height = c_int::try_from(img.height())?;
        ensure!(width > 0 && height > 0, "Empty Tesseract line");
        let h = self.handle.as_ptr();
        let a = &self.api;
        // SAFETY: the tightly packed input buffer remains live until Clear.
        // GetUTF8Text owns a NUL-terminated string freed via TessDeleteText.
        unsafe {
            (a.set_mode)(h, if raw { 13 } else { 7 });
            (a.set_image)(h, img.as_raw().as_ptr(), width, height, 1, width);
            let success = (a.run)(h, ptr::null_mut()) == 0;
            let ptr = if success {
                (a.get_text)(h)
            } else {
                ptr::null_mut()
            };
            if ptr.is_null() {
                (a.clear)(h);
                anyhow::bail!("Tesseract recognition failed");
            }
            let bytes = CStr::from_ptr(ptr).to_bytes().to_vec();
            (a.delete_text)(ptr);
            let conf = (a.confidence)(h).clamp(0, 100) as u8;
            (a.clear)(h);
            let mut s = String::from_utf8(bytes)?;
            if s.ends_with('\n') {
                s.pop();
            }
            Ok((s, conf))
        }
    }
}
