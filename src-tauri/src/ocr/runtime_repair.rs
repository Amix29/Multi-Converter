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
    // The pinned ZIP authenticates its own inventory. Use those hashes instead
    // of inflating the entire runtime to calculate them again for one bad file.
    let mut inventory = std::collections::HashMap::new();
    if let Ok(manifest) = zip.by_name("runtime-manifest.json") {
        let mut bytes = Vec::new();
        manifest
            .take(MAX_MANIFEST_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_MANIFEST_BYTES {
            return Err("OCR_RUNTIME_UNVERIFIED:Manifeste trop volumineux.".into());
        }
        let manifest: ContentManifest =
            serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        for entry in manifest.files {
            if inventory
                .insert(entry.path, (entry.bytes, entry.sha256))
                .is_some()
            {
                return Err("OCR_RUNTIME_UNVERIFIED:Entrée dupliquée.".into());
            }
        }
        inventory.insert(
            "runtime-manifest.json".to_owned(),
            (bytes.len() as u64, format!("{:x}", Sha256::digest(&bytes))),
        );
    }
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
        let (size, hash) = if let Some(record) = inventory.remove(&name) {
            if record.0 != member.size() {
                return Err("OCR_RUNTIME_ARCHIVE:Taille incohérente.".into());
            }
            record
        } else {
            let mut hash = Sha256::new();
            let size = std::io::copy(&mut member, &mut hash).map_err(|e| e.to_string())?;
            (size, format!("{:x}", hash.finalize()))
        };
        drop(member);
        let source = zip.by_index(i).map_err(|e| e.to_string())?;
        let restored = restore_file(
            target,
            &name,
            size,
            &hash,
            source,
            cfg!(unix) && mode.is_some_and(|bits| bits & 0o100 != 0),
        )?;
        if restored {
            runtime_archive::apply_unix_mode(&target.join(relative), mode)?;
        }
    }
    if !inventory.is_empty() {
        return Err("OCR_RUNTIME_ARCHIVE:Ressource manquante.".into());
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
    writer
        .start_file(
            "runtime-manifest.json",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
    let files = ["good", "missing/data", "corrupt"].map(|name| {
        serde_json::json!({
            "path": name, "bytes": 3, "sha256": format!("{:x}",Sha256::digest(b"abc"))
        })
    });
    let manifest = serde_json::json!({"fileCount":3, "totalBytes":9, "aggregateSha256":"fixture", "files":files});
    writer.write_all(manifest.to_string().as_bytes()).unwrap();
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
