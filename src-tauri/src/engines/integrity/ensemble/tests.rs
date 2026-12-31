use super::*;
fn pin(bytes: &[u8]) -> Pin {
    Pin {
        bytes: bytes.len() as u64,
        sha256: format!("{:x}", Sha256::digest(bytes)),
        ..Default::default()
    }
}
#[test]
fn rejects_unsafe_target_or_origin_before_any_io() {
    for name in [
        "",
        "..",
        "/a",
        "a/b",
        "a\\b",
        "../bad",
        "tess/a/b",
        "models//b",
        "models/a.",
        "models/../a",
        "models/c:d",
        "models/ a",
        "models/.x",
        "models/a\0b",
    ] {
        assert!(!safe_name(name), "{name}");
    }
    let mut p = pin(b"data");
    p.method = Some(8);
    p.compressed = Some(1);
    p.compressed_sha256 = Some(p.sha256.clone());
    p.offset = Some(7);
    for url in [
        "https://files.pythonhosted.org.example.com/packages/a.whl",
        "http://files.pythonhosted.org/packages/a.whl",
        "https://files.pythonhosted.org/packages/../a.whl",
        "https://files.pythonhosted.org/packages/a.whl?x",
        "https://github.com/other/releases/download/repair-ocr-x/ensemble.zip",
        "file:///etc/passwd",
    ] {
        p.url = Some(url.into());
        assert!(source::bounds("tess/a.dll", &p).is_err());
        assert!(source::bounds(WORKER, &p).is_err());
    }
    p.url = Some("https://files.pythonhosted.org/packages/a/b.whl".into());
    assert!(source::bounds("tess/a.dll", &p).is_ok());
    assert!(source::bounds(WORKER, &p).is_err());
    p.offset = Some(u64::MAX);
    assert!(source::bounds("tess/a.dll", &p).is_err());
    p.offset = Some(0);
    for size in [0, http::MAX_REQUEST + 1, u64::MAX] {
        p.compressed = Some(size);
        assert!(source::bounds("tess/a.dll", &p).is_err());
    }
}

#[cfg(debug_assertions)]
fn sample(dir: &Path) -> Profile {
    let mut files = BTreeMap::new();
    for (name, data) in [
        (WORKER, "worker"),
        ("models/a", "model"),
        ("tess/a", "library"),
    ] {
        let file = dir.join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, data).unwrap();
        files.insert(name.to_owned(), pin(data.as_bytes()));
    }
    Profile {
        target: String::new(),
        schema_version: 1,
        files,
        local: Some(dir.into()),
        models: Some(dir.join("models")),
    }
}
#[cfg(debug_assertions)]
#[test]
fn heals_missing_truncated_and_same_length_damage_without_touching_healthy_assets() {
    let source = tempfile::tempdir().unwrap();
    let dst = tempfile::tempdir().unwrap();
    let p = sample(source.path());
    let root = dst.path();
    let s = Storage {
        profile: &p,
        root,
        bundle: None,
    };
    let mut cache = Cache::new();
    let flag = AtomicBool::new(false);
    let restart = &mut || Ok(());
    assert!(s.run(&mut cache, &flag, None).is_err());
    assert!(s.run(&mut cache, &flag, Some(restart)).unwrap().changed);
    assert!(
        !s.run(&mut cache, &flag, Some(&mut || panic!()))
            .unwrap()
            .changed
    );
    for (name, data) in [
        (WORKER, ""),
        ("models/a", "MODEL"),
        ("tess/a", "trunc"),
        ("models/a", "too long"),
    ] {
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(root.join(name), data).unwrap();
        assert!(s.run(&mut cache, &flag, None).is_err());
        let before = cache
            .keys()
            .filter(|k| **k != root.join(name))
            .map(|k| (k.clone(), stamp(k)))
            .collect::<Vec<_>>();
        let ready = s.run(&mut cache, &flag, Some(restart)).unwrap();
        assert!(ready.changed);
        assert_eq!(ready.downloaded, 0);
        for (k, v) in before {
            assert!(stamp(&k) == v)
        }
        assert_eq!(
            fs::read(root.join(name)).unwrap(),
            fs::read(source.path().join(name)).unwrap()
        );
        assert!(s.run(&mut Cache::new(), &flag, None).is_ok());
    }
    let cmd = root.join(WORKER);
    let modified = cmd.metadata().unwrap().modified().unwrap();
    fs::write(&cmd, b"WORKER").unwrap();
    fs::File::options()
        .write(true)
        .open(cmd)
        .unwrap()
        .set_modified(modified)
        .unwrap();
    assert!(s.run(&mut cache, &flag, Some(restart)).unwrap().changed);
    let original = root.join("models/a");
    fs::rename(&original, source.path().join("saved"))
        .unwrap_or_else(|_| panic!("missing local file"));
    assert!(s.run(&mut cache, &flag, Some(restart)).unwrap().changed);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(root.join(WORKER), fs::Permissions::from_mode(0o600)).unwrap();
        assert!(s.run(&mut cache, &flag, Some(restart)).unwrap().changed);
        assert!(source::executable(&root.join(WORKER)));
    }
}

#[cfg(debug_assertions)]
#[test]
fn fails_closed_on_busy_cancel_bad_source_and_unlisted_files() {
    let origin = tempfile::tempdir().unwrap();
    let target = tempfile::tempdir().unwrap();
    let p = sample(origin.path());
    let s = Storage {
        root: target.path(),
        profile: &p,
        bundle: None,
    };
    let flag = AtomicBool::new(true);
    let mut cache = Cache::new();
    assert!(s.run(&mut cache, &flag, Some(&mut || panic!())).is_err());
    flag.store(false, Ordering::Release);
    assert!(
        s.run(&mut cache, &flag, Some(&mut || Err("busy".into())))
            .is_err()
    );
    assert_eq!(fs::read_dir(s.root).unwrap().count(), 0);
    s.run(&mut cache, &flag, Some(&mut || Ok(()))).unwrap();
    let leftover = s.root.join(".mc-repair-0123456789abcdefghijklmn.tmp");
    fs::write(leftover, b"temporary").unwrap();
    check_layout(s.root, &p).unwrap();
    assert!(!files::temporary(".mc-repair-0123456789abcdefghijklmn.dll"));
    assert!(!files::temporary(".mc-repair-bad.tmp"));
    let victim = s.root.join("models/a");
    fs::write(&victim, b"bad").unwrap();
    fs::write(origin.path().join("models/a"), b"WRONG").unwrap();
    assert!(s.run(&mut cache, &flag, Some(&mut || Ok(()))).is_err());
    assert_eq!(fs::read(&victim).unwrap(), b"bad");
    for name in ["models/b", "tess/unpinned.dll", "extra.dll"] {
        let path = s.root.join(name);
        fs::write(&path, b"x").unwrap();
        assert!(check_layout(s.root, &p).is_err());
        fs::rename(path, origin.path().join(name)).unwrap();
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(origin.path(), s.root.join("other")).unwrap();
        assert!(check_layout(s.root, &p).is_err());
        assert!(directory(&s.root.join("other"), true).is_err());
    }
}

#[cfg(debug_assertions)]
#[test]
#[ignore = "requires a pinned native profile prepared with stage-ocr-ensemble"]
fn real_profile_selective_repair_and_execution() {
    let p = profile().unwrap();
    let dst = tempfile::tempdir().unwrap();
    let root = dst.path();
    let storage = Storage {
        root,
        profile: p,
        bundle: None,
    };
    let cancel = AtomicBool::new(false);
    let mut cache = Cache::new();
    let mut restart = || Ok(());
    let ready = storage
        .run(&mut cache, &cancel, Some(&mut restart))
        .unwrap();
    assert!(ready.changed);
    let library = p.files.keys().find(|k| k.contains("onnxruntime")).unwrap();
    for key in ["models/marks.onnx", library, "models/pg.json", WORKER] {
        let path = root.join(key);
        fs::write(&path, b"broken").unwrap();
        assert!(storage.run(&mut cache, &cancel, None).is_err());
        assert!(
            storage
                .run(&mut cache, &cancel, Some(&mut restart))
                .unwrap()
                .changed
        );
        assert!(files::healthy(root, &p.files[key].entry(key)));
    }
    assert!(
        !storage
            .run(&mut Cache::new(), &cancel, None)
            .unwrap()
            .changed
    );
    crate::ocr::check_native_reader(ready.executable, ready.models);
}

#[cfg(debug_assertions)]
#[test]
#[ignore = "uses the official upstream libraries and a prepared native worker"]
fn real_recovery_from_official_ranges() {
    let mut p: Profile = serde_json::from_str(INDEX).unwrap();
    p.check(crate::ocr::runtime::platform_key()).unwrap();
    let bundle = p.local.take().unwrap();
    p.models = None;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let storage = Storage {
        root,
        profile: &p,
        bundle: Some(&bundle),
    };
    let flag = AtomicBool::new(false);
    let mut cache = Cache::new();
    let before = &mut || Ok(());
    let first = storage.run(&mut cache, &flag, Some(before)).unwrap();
    let expected: u64 = p.files.values().filter_map(|pin| pin.compressed).sum();
    assert_eq!(first.downloaded, expected);
    assert_eq!(first.models, bundle.join("models"));
    assert!(!root.join("models").exists());
    let lib = p
        .files
        .iter()
        .find(|(k, _)| k.contains("onnxruntime"))
        .unwrap();
    fs::write(root.join(lib.0), b"bad").unwrap();
    let fixed = storage.run(&mut cache, &flag, Some(before)).unwrap();
    assert!(fixed.changed);
    assert_eq!(fixed.downloaded, lib.1.compressed.unwrap());
    let healthy = storage
        .run(&mut Cache::new(), &flag, Some(&mut || panic!()))
        .unwrap();
    assert!(!healthy.changed);
    assert_eq!(healthy.downloaded, 0);
    println!(
        "initial {} bytes, single repair {}, clean verification 0",
        first.downloaded, fixed.downloaded
    );
    crate::ocr::check_native_reader(healthy.executable, healthy.models);
}

#[test]
#[ignore = "reads an unmodified local output of stage-ocr-ensemble --pack"]
fn verify_ensemble_repair_zip_members() {
    use std::io::{Read, Seek, SeekFrom};
    let zip = PathBuf::from(std::env::var_os("MC_OCR_TEST_ZIP").unwrap());
    let index = zip.with_extension("zip.json");
    let p: Profile = serde_json::from_slice(&fs::read(index).unwrap()).unwrap();
    p.check(crate::ocr::runtime::platform_key()).unwrap();
    let mut input = fs::File::open(&zip).unwrap();
    let temp = tempfile::tempdir().unwrap();
    let mut restored = 0;
    for (name, pin) in &p.files {
        if name != WORKER && !name.starts_with("models/") {
            continue;
        }
        let (_, start, end) = source::bounds(name, pin).unwrap();
        input.seek(SeekFrom::Start(start)).unwrap();
        let mut bytes = vec![0u8; (end - start) as usize];
        input.read_exact(&mut bytes).unwrap();
        let item = pin.entry(name);
        let half = bytes.len() / 2;
        bytes[half] ^= 1;
        assert!(source::unpack(&bytes, pin, temp.path(), &item).is_err());
        assert!(!temp.path().join(name).exists());
        bytes[half] ^= 1;
        source::unpack(&bytes, pin, temp.path(), &item).unwrap();
        assert!(files::healthy(temp.path(), &item));
        restored += 1;
    }
    assert_eq!(restored, 29);
}
