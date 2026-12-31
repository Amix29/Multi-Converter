use super::*;
use flate2::read::DeflateDecoder;
use reqwest::blocking::Client;
const WHEEL: &str = "https://files.pythonhosted.org/packages/";
const PACK: &str = "https://github.com/Amix29/Multi-Converter/releases/download/repair-ocr-";

pub(super) fn bounds<'a>(name: &str, pin: &'a Pin) -> Result<(&'a str, u64, u64)> {
    let url = pin.url.as_deref().ok_or(ERROR)?;
    let allowed = if name == WORKER || name.starts_with("models/") {
        url.strip_prefix(PACK)
            .and_then(|s| s.strip_suffix("/ensemble.zip"))
            .is_some_and(digest)
    } else {
        url.strip_prefix(WHEEL)
            .and_then(|s| s.strip_suffix(".whl"))
            .is_some_and(|s| {
                !s.is_empty()
                    && s.split('/').all(|segment| {
                        !segment.is_empty()
                            && !segment.starts_with('.')
                            && segment
                                .bytes()
                                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
                    })
            })
    };
    let start = pin.offset.ok_or(ERROR)?;
    let count = pin.compressed.ok_or(ERROR)?;
    if !allowed
        || pin.method != Some(8)
        || !(1..=http::MAX_REQUEST).contains(&count)
        || !pin.compressed_sha256.as_deref().is_some_and(digest)
    {
        return Err(ERROR.into());
    }
    Ok((url, start, start.checked_add(count).ok_or(ERROR)?))
}

pub(super) fn unpack(data: &[u8], pin: &Pin, root: &Path, item: &Entry) -> Result<()> {
    if Some(data.len() as u64) != pin.compressed
        || pin.compressed_sha256.as_deref() != Some(&format!("{:x}", Sha256::digest(data)))
    {
        return Err(ERROR.into());
    }
    // files::replace limits decoding to the pinned output size + 1 and
    // verifies the uncompressed digest before the atomic rename.
    files::replace(root, item, DeflateDecoder::new(data)).map_err(|_| ERROR.into())
}
pub(super) fn restore(
    _p: &Profile,
    bundle: Option<&Path>,
    root: &Path,
    item: &Entry,
    pin: &Pin,
    client: &mut Option<Client>,
    cancel: &AtomicBool,
) -> Result<u64> {
    #[cfg(debug_assertions)]
    if let Some(local) = &_p.local {
        let file = if let Some(name) = item.name.strip_prefix("models/") {
            _p.models.as_ref().ok_or(ERROR)?.join(name)
        } else {
            local.join(item.name)
        };
        // A missing private source never turns into a public upload or
        // network fallback. The output must match the embedded pin.
        if !file.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return Err(ERROR.into());
        }
        files::replace(root, item, fs::File::open(file).map_err(|_| ERROR)?).map_err(|_| ERROR)?;
        return Ok(0);
    }
    if let Some(origin) = bundle.filter(|_| item.name == WORKER || item.name.starts_with("models/"))
        && files::healthy(origin, item)
    {
        files::replace(
            root,
            item,
            fs::File::open(origin.join(item.name)).map_err(|_| ERROR)?,
        )
        .map_err(|_| ERROR)?;
        return Ok(0);
    }
    let (url, start, end) = bounds(item.name, pin)?;
    let mirror = std::env::var("MULTI_CONVERTER_REPAIR_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .filter(|_| url.starts_with(PACK));
    let bytes = if let Some(port) = mirror {
        let local = http::client(true)?;
        let route = url.strip_prefix(PACK).ok_or(ERROR)?;
        http::fetch(
            &local,
            &format!("http://127.0.0.1:{port}/repair-ocr-{route}"),
            start,
            end,
        )
    } else {
        if client.is_none() {
            *client = Some(http::client(false)?)
        }
        http::fetch(client.as_ref().ok_or(ERROR)?, url, start, end)
    }
    .map_err(|_| "OCR_RUNTIME_MISSING:Réparation réseau indisponible")?;
    if cancel.load(Ordering::Acquire) {
        return Err("OCR_CANCELLED".into());
    }
    unpack(&bytes, pin, root, item)?;
    Ok(end - start)
}
#[cfg(unix)]
pub(super) fn executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|m| m.permissions().mode() & 0o100 != 0)
}
#[cfg(unix)]
pub(super) fn make_executable(path: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(|_| ERROR.into())
}
#[cfg(not(unix))]
pub(super) fn executable(_: &Path) -> bool {
    true
}
#[cfg(not(unix))]
pub(super) fn make_executable(_: &Path) -> Result<()> {
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    #[test]
    fn verify_both_digests_and_preserve_file_on_every_failure() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("model");
        let encode = |data: &[u8]| {
            let mut writer = flate2::write::DeflateEncoder::new(vec![], Default::default());
            writer.write_all(data).unwrap();
            writer.finish().unwrap()
        };
        let good = encode(b"new");
        let sha = |v: &[u8]| format!("{:x}", Sha256::digest(v));
        fs::write(&file, b"old").unwrap();
        for data in [
            good[..good.len() - 1].to_vec(),
            vec![0; good.len()],
            encode(&vec![0; 2_000_000]),
            encode(b"bad"),
            encode(b"no"),
            good.clone(),
        ] {
            let pass = data == good;
            let pin = Pin {
                bytes: 3,
                sha256: sha(b"new"),
                compressed: Some(data.len() as u64),
                compressed_sha256: Some(if data.len() < good.len() {
                    sha(&good)
                } else {
                    sha(&data)
                }),
                ..Default::default()
            };
            assert_eq!(
                unpack(&data, &pin, folder.path(), &pin.entry("model")).is_ok(),
                pass
            );
            assert_eq!(
                &fs::read(&file).unwrap(),
                if pass { b"new" } else { b"old" }
            );
            assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
        }
    }
}
