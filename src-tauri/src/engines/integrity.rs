//! Manual diagnostics only. Never hash the entire installation during startup.
#[cfg(all(windows, not(debug_assertions)))]
pub(super) fn damaged() -> Result<Vec<String>, String> {
    let root = std::env::current_exe().map_err(|e| e.to_string())?;
    inspect(
        root.parent().ok_or("Missing application directory")?,
        include_str!(concat!(env!("OUT_DIR"), "/installed.tsv")),
    )
}

#[cfg(not(all(windows, not(debug_assertions))))]
pub(super) fn damaged() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

#[cfg(any(test, all(windows, not(debug_assertions))))]
fn inspect(root: &std::path::Path, manifest: &str) -> Result<Vec<String>, String> {
    use sha2::{Digest, Sha256};
    let mut failed = std::collections::BTreeSet::new();
    for row in manifest.lines() {
        let mut fields = row.split('\t');
        let (Some(name), Some(bytes), Some(digest)) = (fields.next(), fields.next(), fields.next())
        else {
            return Err("Invalid application inventory".into());
        };
        let id = match name.split('/').next() {
            Some("engines") => name.split('/').nth(1).ok_or("Missing engine")?,
            Some("ocr") => "ocr",
            _ => name.trim_end_matches(".exe"),
        };
        if failed.contains(id) {
            continue;
        }
        let matches = || -> Option<bool> {
            let path = root.join(name);
            let mut file = std::fs::File::open(&path).ok()?;
            if !file.metadata().ok()?.is_file()
                || file.metadata().ok()?.len() != bytes.parse::<u64>().ok()?
            {
                return Some(false);
            }
            let mut hash = Sha256::new();
            std::io::copy(&mut file, &mut hash).ok()?;
            Some(format!("{:x}", hash.finalize()) == digest)
        };
        if matches() != Some(true) {
            failed.insert(id);
        }
    }
    Ok(failed.into_iter().map(str::to_owned).collect())
}

#[cfg(test)]
mod tests {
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
