use super::RepairReport;
use flate2::{Compression, read::DeflateDecoder, write::DeflateEncoder};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};

const CACHE: &str = "mc-recovery.bin";

struct Entry<'a> {
    name: &'a str,
    size: u64,
    hash: &'a str,
    id: &'a str,
}
fn entry(row: &str) -> io::Result<Entry<'_>> {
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

// The first 32 bytes bind this reserve to the exact build inventory.
// One offset per independent deflate stream allows selective, bounded reads.
pub(super) fn seed(root: &Path, manifest: &str) -> io::Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(root)?;
    temp.write_all(&Sha256::digest(manifest))?;
    let mut offsets = Vec::new();
    temp.seek(SeekFrom::Start(32 + 8 * manifest.lines().count() as u64))?;
    for row in manifest.lines() {
        let item = entry(row)?;
        offsets.push(temp.stream_position()?);
        let mut writer = DeflateEncoder::new(&mut temp, Compression::fast());
        transfer(
            File::open(path_for(root, item.name, false)?)?,
            &mut writer,
            &item,
        )?;
        writer.finish()?;
    }
    temp.seek(SeekFrom::Start(32))?;
    for offset in offsets {
        temp.write_all(&offset.to_le_bytes())?;
    }
    temp.rewind()?;
    let mut digest = Sha256::new();
    io::copy(&mut temp, &mut digest)?;
    temp.write_all(&digest.finalize())?;
    temp.as_file().sync_all()?;
    temp.persist(path_for(root, CACHE, false)?)?;
    Ok(())
}

fn open(root: &Path, manifest: &str) -> io::Result<File> {
    let mut file = File::open(path_for(root, CACHE, false)?)?;
    let mut header = [0; 32];
    file.read_exact(&mut header)?;
    if header != Sha256::digest(manifest)[..] {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(file)
}

// A damaged reserve can still rescue intact streams: validate each against
// the executable first, then regenerate the reserve from a healthy tree.
fn complete(file: &mut File) -> io::Result<bool> {
    let len = file.metadata()?.len();
    if !(64..=2_147_483_648).contains(&len) {
        return Ok(false);
    }
    file.rewind()?;
    let mut hash = Sha256::new();
    io::copy(&mut file.take(len - 32), &mut hash)?;
    let mut digest = [0; 32];
    file.read_exact(&mut digest)?;
    Ok(digest == hash.finalize()[..])
}

fn restore(root: &Path, file: &mut File, index: usize, item: &Entry) -> io::Result<()> {
    let mut bytes = [0; 8];
    file.seek(SeekFrom::Start(32 + 8 * index as u64))?;
    file.read_exact(&mut bytes)?;
    file.seek(SeekFrom::Start(u64::from_le_bytes(bytes)))?;
    let path = path_for(root, item.name, true)?;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    transfer(
        DeflateDecoder::new(file.take(item.size * 2 + 65536)),
        &mut temp,
        item,
    )?;
    temp.as_file().sync_all()?;
    temp.persist(path_for(root, item.name, false)?)?;
    Ok(())
}

pub(super) fn maintain(root: &Path, manifest: &str, repair: bool) -> Result<RepairReport, String> {
    let mut cache = if repair {
        open(root, manifest).ok()
    } else {
        None
    };
    let mut failed = BTreeSet::new();
    let mut restored = BTreeSet::new();
    for (index, row) in manifest.lines().enumerate() {
        let item = entry(row).map_err(|e| e.to_string())?;
        let valid = path_for(root, item.name, false)
            .and_then(File::open)
            .and_then(|file| transfer(file, io::sink(), &item))
            .is_ok();
        if valid {
            continue;
        }
        if cache
            .as_mut()
            .is_some_and(|file| restore(root, file, index, &item).is_ok())
        {
            restored.insert(item.id.to_string());
        } else {
            failed.insert(item.id.to_string());
        }
    }
    let intact = cache
        .as_mut()
        .is_some_and(|file| complete(file).unwrap_or(false));
    drop(cache);
    let unavailable = repair
        && !intact
        && (!failed.is_empty()
            || !root.join("uninstall.exe").is_file()
            || seed(root, manifest).is_err());
    Ok(RepairReport {
        repaired_resources: restored.difference(&failed).cloned().collect(),
        damaged_resources: failed.into_iter().collect(),
        recovery_unavailable: unavailable,
        local_repair: true,
    })
}
