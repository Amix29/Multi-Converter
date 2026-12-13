use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
};

#[derive(Debug)]
pub(super) struct Entry<'a> {
    pub name: &'a str,
    pub size: u64,
    pub hash: &'a str,
    #[cfg_attr(all(unix, not(test)), allow(dead_code))]
    pub id: &'a str,
}
#[cfg(any(windows, test))]
pub(super) fn entry(row: &str) -> io::Result<Entry<'_>> {
    let mut fields = row.split('\t');
    let name = fields.next().ok_or(io::ErrorKind::InvalidData)?;
    let size = fields
        .next()
        .and_then(|s| s.parse().ok())
        .ok_or(io::ErrorKind::InvalidData)?;
    let hash = fields.next().ok_or(io::ErrorKind::InvalidData)?;
    let id = match name.split('/').next() {
        Some("engines") => name.split('/').nth(1).ok_or(io::ErrorKind::InvalidData)?,
        Some("ocr") => "ocr",
        _ => name.trim_end_matches(".exe"),
    };
    Ok(Entry {
        name,
        size,
        hash,
        id,
    })
}

// Do not follow junctions out of the installation or redirect a write through a link.
fn path_for(root: &Path, name: &str, create: bool) -> io::Result<std::path::PathBuf> {
    let mut path = root.to_owned();
    let mut parts = name.split('/').peekable();
    while let Some(part) = parts.next() {
        path.push(part);
        if parts.peek().is_some() {
            if create && !path.try_exists()? {
                fs::create_dir(&path)?;
            }
            let meta = path.symlink_metadata()?;
            if !meta.is_dir() {
                return Err(io::ErrorKind::InvalidData.into());
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err(io::ErrorKind::InvalidData.into());
                }
            }
        } else if path.try_exists()? && !path.symlink_metadata()?.is_file() {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    Ok(path)
}

fn transfer(input: impl Read, mut out: impl Write, item: &Entry) -> io::Result<()> {
    let mut reader = input.take(item.size + 1);
    let mut hash = Sha256::new();
    let mut buf = [0; 65536];
    let mut size = 0;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        size += n as u64;
        hash.update(&buf[..n]);
        out.write_all(&buf[..n])?;
    }
    if size != item.size || format!("{:x}", hash.finalize()) != item.hash {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(())
}

pub(super) fn healthy(root: &Path, item: &Entry) -> bool {
    path_for(root, item.name, false)
        .and_then(File::open)
        .and_then(|file| {
            if file.metadata()?.len() != item.size {
                return Err(io::ErrorKind::InvalidData.into());
            }
            transfer(file, io::sink(), item)
        })
        .is_ok()
}

// Untrusted bodies never supply the destination. Publish only verified
// bytes from the same directory, so an interrupted download cannot replace a file.
pub(super) fn replace(root: &Path, item: &Entry, input: impl Read) -> io::Result<()> {
    path_for(root, item.name, true)?;
    let mut file = tempfile::Builder::new()
        .prefix(".mc-repair-")
        .suffix(".tmp")
        .rand_bytes(24)
        .tempfile_in(root)?;
    transfer(input, &mut file, item)?;
    file.as_file().sync_all()?;
    let temp = file.into_temp_path();
    #[cfg(windows)]
    if item.size >= super::storage::MIN_BYTES
        && super::storage::stored_bytes(&temp).is_ok_and(|allocated| allocated >= item.size)
    {
        let _ = super::storage::compress(&temp);
    }
    temp.persist(path_for(root, item.name, false)?)?;
    Ok(())
}

// Crash recovery is limited to stale private temporary names in the app root.
// Normal transfer and validation errors drop the temporary file immediately.
#[cfg(all(windows, not(debug_assertions)))]
pub(super) fn sweep(root: &Path) {
    let Ok(items) = fs::read_dir(root) else {
        return;
    };
    for entry in items.flatten() {
        let name = entry.file_name();
        let Some(token) = name
            .to_str()
            .and_then(|s| s.strip_prefix(".mc-repair-"))
            .and_then(|s| s.strip_suffix(".tmp"))
        else {
            continue;
        };
        if token.len() == 24
            && token.bytes().all(|c| c.is_ascii_alphanumeric())
            && entry.file_type().is_ok_and(|t| t.is_file())
            && entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age.as_secs() > 3600)
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}
