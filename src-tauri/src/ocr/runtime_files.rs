use super::*;

pub(super) fn model_directory(root: &Path) -> PathBuf {
    let dir = root.join("models");
    #[cfg(all(unix, not(debug_assertions)))]
    let dir = crate::engines::integrity::portable::models(dir);
    dir
}

fn trusted_link(_root: &Path, _path: &Path) -> bool {
    #[cfg(all(unix, not(debug_assertions)))]
    return crate::engines::integrity::portable::trusted_link(_root, _path);
    #[cfg(any(windows, debug_assertions))]
    false
}

pub(super) fn safe_relative_path(value: &str) -> Result<PathBuf, String> {
    crate::path_safety::resource_relative(value)
        .ok_or_else(|| "OCR_RUNTIME_UNVERIFIED:Chemin de ressource OCR dangereux.".to_string())
}

pub(super) fn sha256(path: &Path, canceled: &AtomicBool) -> Result<String, String> {
    let mut file = File::open(path).map_err(|error| format!("OCR_RUNTIME_UNVERIFIED:{error}"))?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        ensure_not_canceled(canceled)?;
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("OCR_RUNTIME_UNVERIFIED:{error}"))?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

pub(super) fn count_regular_files(
    root: &Path,
    manifest_path: &Path,
    retired: Option<&[ContentFile]>,
    canceled: &AtomicBool,
) -> Result<usize, String> {
    let old: std::collections::HashMap<_, _> = retired
        .unwrap_or_default()
        .iter()
        .map(|entry| (entry.path.as_str(), entry))
        .collect();
    let mut count = 0usize;
    let mut pending = vec![root.to_path_buf()];
    while let Some(directory) = pending.pop() {
        ensure_not_canceled(canceled)?;
        for entry in
            fs::read_dir(directory).map_err(|error| format!("OCR_RUNTIME_UNVERIFIED:{error}"))?
        {
            ensure_not_canceled(canceled)?;
            let entry = entry.map_err(|error| format!("OCR_RUNTIME_UNVERIFIED:{error}"))?;
            let path = entry.path();
            let kind = entry
                .file_type()
                .map_err(|error| format!("OCR_RUNTIME_UNVERIFIED:{error}"))?;
            if kind.is_dir() {
                pending.push(path);
            } else if kind.is_file() || (kind.is_symlink() && trusted_link(root, &path)) {
                if path != manifest_path {
                    let relative = path
                        .strip_prefix(root)
                        .map_err(|error| format!("OCR_RUNTIME_UNVERIFIED:{error}"))?
                        .to_string_lossy()
                        .replace('\\', "/");
                    if let Some(legacy) = old.get(relative.as_str()) {
                        if entry
                            .metadata()
                            .map_err(|error| format!("OCR_RUNTIME_UNVERIFIED:{error}"))?
                            .len()
                            != legacy.bytes
                            || sha256(&path, canceled)? != legacy.sha256
                        {
                            return Err(format!(
                                "OCR_RUNTIME_UNVERIFIED:Modified legacy resource: {relative}"
                            ));
                        }
                    } else {
                        count += 1;
                    }
                }
            } else {
                return Err("OCR_RUNTIME_UNVERIFIED:Entrée OCR non régulière.".to_string());
            }
        }
    }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_exact_original_legacy_files_can_remain_after_an_upgrade() {
        let temp = tempfile::tempdir().unwrap();
        let manifest = temp.path().join("runtime-manifest.json");
        fs::write(&manifest, b"{}").unwrap();
        fs::write(temp.path().join("active.bin"), b"active").unwrap();
        let legacy = temp.path().join("obsolete.h");
        fs::write(&legacy, b"original").unwrap();
        let canceled = AtomicBool::new(false);
        let rules = vec![ContentFile {
            path: "obsolete.h".into(),
            bytes: 8,
            sha256: sha256(&legacy, &canceled).unwrap(),
        }];
        assert_eq!(
            count_regular_files(temp.path(), &manifest, Some(&rules), &canceled).unwrap(),
            1
        );
        fs::write(&legacy, b"modified").unwrap();
        assert!(count_regular_files(temp.path(), &manifest, Some(&rules), &canceled).is_err());
        fs::write(&legacy, b"original").unwrap();
        fs::write(temp.path().join("unknown.dll"), b"unexpected").unwrap();
        assert_eq!(
            count_regular_files(temp.path(), &manifest, Some(&rules), &canceled).unwrap(),
            2
        );
        assert_eq!(
            count_regular_files(temp.path(), &manifest, None, &canceled).unwrap(),
            3
        );
    }
}
