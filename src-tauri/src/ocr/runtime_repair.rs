use super::*;
use crate::engines::integrity::portable::restore_file;
use std::io::{Seek, SeekFrom};

// Authenticate the same file handle we will actually read from. Never trust a
// manifest or executable supplied by the writable extraction cache.
fn recover(archive: &Path, digest: &str, target: &Path) -> Result<(), String> {
    let mut input = File::open(archive).map_err(|e| e.to_string())?;
    let mut sum = Sha256::new();
    std::io::copy(&mut input, &mut sum).map_err(|e| e.to_string())?;
    if format!("{:x}", sum.finalize()) != digest {
        return Err("OCR_RUNTIME_UNVERIFIED:Archive OCR modifiée.".into());
    }
    input.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(input).map_err(|e| e.to_string())?;
    for i in 0..zip.len() {
        let mut member = zip.by_index(i).map_err(|e| e.to_string())?;
        if member.is_dir() {
            continue;
        }
        let name = member.name().map_err(|e| e.to_string())?.into_owned();
        let relative = safe_relative_path(&name)?;
        let mode = member.unix_mode();
        if mode.is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err("OCR_RUNTIME_ARCHIVE:Lien interdit.".into());
        }
        let mut hash = Sha256::new();
        let size = std::io::copy(&mut member, &mut hash).map_err(|e| e.to_string())?;
        drop(member);
        let source = zip.by_index(i).map_err(|e| e.to_string())?;
        let restored = restore_file(
            target,
            &name,
            size,
            &format!("{:x}", hash.finalize()),
            source,
            cfg!(unix) && mode.is_some_and(|bits| bits & 0o100 != 0),
        )?;
        if restored {
            runtime_archive::apply_unix_mode(&target.join(relative), mode)?;
        }
    }
    Ok(())
}

#[cfg(all(unix, not(debug_assertions)))]
pub(crate) fn repair_cached(app: &AppHandle, root: &Path) -> Result<bool, String> {
    let selection = selection(&parse_lock()?)?;
    let platform = &selection.platform;
    let artifact = selection.artifact.as_ref().ok_or("Missing OCR artifact")?;
    let archive = runtime_archive::archive_path(root, platform);
    if !archive.is_file() {
        return Err("Missing runtime archive".into());
    }
    let parent = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("ocr-runtime");
    let target = parent.join(format!("{platform}-{}", artifact.aggregate_sha256));
    for path in [&parent, &target] {
        match path.symlink_metadata() {
            Ok(m) if m.is_dir() => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            _ => return Err("Invalid runtime cache".into()),
        }
    }
    let worker = target.join(
        Path::new(&selection.executable)
            .file_name()
            .ok_or("Missing executable name")?,
    );
    let verify = || {
        use std::os::unix::fs::PermissionsExt;
        if !worker
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o100 != 0)
        {
            return Err("Missing executable permission on the OCR worker".into());
        }
        verify_content_manifest(
            &target,
            &target.join("runtime-manifest.json"),
            artifact,
            &AtomicBool::new(false),
            &mut |_| {},
        )
    };
    if verify().is_ok() {
        return Ok(false);
    }
    let lock: serde_json::Value = serde_json::from_str(RUNTIME_LOCK).map_err(|e| e.to_string())?;
    let hash = lock["platformSelections"]
        .as_array()
        .and_then(|list| {
            list.iter()
                .find(|item| item["platform"] == platform.as_str())
        })
        .and_then(|item| item["archive"]["sha256"].as_str())
        .ok_or("Missing archive digest")?;
    recover(&archive, hash, &target)?;
    verify()?;
    Ok(true)
}

#[test]
fn selective_archive_recovery_is_authenticated_and_repeatable() {
    use std::io::Write;
    let temp = tempfile::tempdir().unwrap();
    let archive = temp.path().join("runtime.zip");
    let mut writer = zip::ZipWriter::new(File::create(&archive).unwrap());
    for name in ["good", "missing/data", "corrupt"] {
        writer
            .start_file(
                name,
                zip::write::SimpleFileOptions::default().unix_permissions(if name == "corrupt" {
                    0o755
                } else {
                    0o644
                }),
            )
            .unwrap();
        writer.write_all(b"abc").unwrap();
    }
    writer.finish().unwrap();
    let target = temp.path().join("out");
    fs::create_dir(&target).unwrap();
    fs::write(target.join("good"), b"abc").unwrap();
    fs::write(target.join("corrupt"), b"xyz").unwrap();
    let original = target.join("good").metadata().unwrap().modified().unwrap();
    assert!(recover(&archive, "wrong", &target).is_err());
    assert_eq!(fs::read(target.join("corrupt")).unwrap(), b"xyz");
    let digest = sha256(&archive, &AtomicBool::new(false)).unwrap();
    for _ in 0..2 {
        recover(&archive, &digest, &target).unwrap();
        assert_eq!(fs::read(target.join("missing/data")).unwrap(), b"abc");
        assert_eq!(fs::read(target.join("corrupt")).unwrap(), b"abc");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let file = target.join("corrupt");
            assert_ne!(file.metadata().unwrap().permissions().mode() & 0o100, 0);
            fs::set_permissions(file, fs::Permissions::from_mode(0o644)).unwrap();
        }
        assert_eq!(
            original,
            target.join("good").metadata().unwrap().modified().unwrap()
        );
    }
}
