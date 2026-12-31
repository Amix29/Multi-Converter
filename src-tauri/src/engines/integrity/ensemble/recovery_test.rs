//! Offline end-to-end repair with an actual release pack, supplied by
//! scripts/test-ocr-ensemble-repair.mjs on an ephemeral loopback port.
use super::*;

#[test]
#[ignore = "requires a matching local ZIP and a pre-qualified development worker"]
fn real_interrupted_range_repair_and_retry() {
    let dev = profile().unwrap();
    let zip = PathBuf::from(std::env::var_os("MC_OCR_TEST_ZIP").unwrap());
    assert!(
        std::env::var("MULTI_CONVERTER_REPAIR_PORT")
            .unwrap()
            .parse::<u16>()
            .is_ok_and(|port| port > 0)
    );
    let p: Profile =
        serde_json::from_slice(&fs::read(zip.with_extension("zip.json")).unwrap()).unwrap();
    p.check(crate::ocr::runtime::platform_key()).unwrap();
    assert!(p.local.is_none() && p.models.is_none());
    let writable = tempfile::tempdir().unwrap();
    let packaged = tempfile::tempdir().unwrap();
    let root = writable.path();
    let bundle = packaged.path();
    let model = "models/detector.onnx";
    for (name, pin) in &p.files {
        assert_eq!(dev.files[name].sha256, pin.sha256);
        if name == WORKER || name == model {
            continue;
        }
        let (file, dst) = if let Some(key) = name.strip_prefix("models/") {
            (dev.models.as_ref().unwrap().join(key), bundle.join(name))
        } else {
            (dev.local.as_ref().unwrap().join(name), root.join(name))
        };
        fs::create_dir_all(dst.parent().unwrap()).unwrap();
        fs::copy(file, dst).unwrap();
    }
    let storage = Storage {
        root,
        profile: &p,
        bundle: Some(bundle),
    };
    fs::write(root.join(WORKER), b"previous worker").unwrap();
    let flag = AtomicBool::new(false);
    let mut cache = Cache::new();
    let before = &mut || Ok(());
    // HTTP 200, truncated 206, then a bit flip of the right size.
    for _ in 0..3 {
        assert!(storage.run(&mut cache, &flag, Some(before)).is_err());
        assert_eq!(fs::read(root.join(WORKER)).unwrap(), b"previous worker");
        assert!(!root.join(model).exists());
        assert!(
            !fs::read_dir(root)
                .unwrap()
                .any(|e| files::temporary(e.unwrap().file_name().to_str().unwrap()))
        );
    }
    let fixed = storage.run(&mut cache, &flag, Some(before)).unwrap();
    assert_eq!(
        fixed.downloaded,
        p.files[WORKER].compressed.unwrap() + p.files[model].compressed.unwrap()
    );
    assert!(fixed.changed);
    assert!(!bundle.join(model).exists());
    let clean = storage
        .run(&mut Cache::new(), &flag, Some(&mut || panic!()))
        .unwrap();
    assert!(!clean.changed);
    assert_eq!(clean.downloaded, 0);
    crate::ocr::check_native_reader(clean.executable, clean.models);
}
