//! Range requests for individual ZIP entries. No remote manifest, paths or
//! compression flags are trusted. A whole-archive 200 is deliberately rejected.
use super::{Entry, RepairReport, entry, healthy, replace};
use flate2::read::DeflateDecoder;
use reqwest::{
    blocking::Client,
    header::{CONTENT_RANGE, RANGE},
    redirect::Policy,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
    time::Duration,
};

const INDEX: &str = include_str!("../../../../tools/windows-footprint/repair-index.tsv");
const ORIGIN: &str = "https://github.com/Amix29/Multi-Converter/releases/download/";
const MAX_REQUEST: u64 = 96 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

struct Part<'a> {
    item: Entry<'a>,
    archive: &'static str,
    offset: u64,
    len: u64,
    deflate: bool,
}

fn missing<'a>(root: &Path, inventory: &'a str, index: &'static str) -> Result<Vec<Part<'a>>> {
    let mut rows = index.lines().skip(1).peekable();
    let mut packages = BTreeMap::new();
    while rows.peek().is_some_and(|s| s.starts_with('@')) {
        let (key, path) = rows.next().unwrap()[1..]
            .split_once('\t')
            .ok_or("Invalid repair package")?;
        packages.insert(key, path);
    }
    let mut parts = Vec::new();
    for line in inventory.lines() {
        let item = entry(line).map_err(|e| e.to_string())?;
        let row = rows.next().ok_or("Incomplete repair index")?;
        if healthy(root, &item) {
            continue;
        }
        let mut fields = row.split('\t');
        let archive = *packages
            .get(fields.next().unwrap_or_default())
            .ok_or("Unknown package")?;
        let mut number = || {
            fields
                .next()
                .and_then(|n| n.parse::<u64>().ok())
                .ok_or("Invalid range")
        };
        let offset = number()?;
        let len = number()?;
        let method = number()?;
        if len > MAX_REQUEST || offset.checked_add(len).is_none() || !matches!(method, 0 | 8) {
            return Err("Invalid component".into());
        }
        parts.push(Part {
            item,
            archive,
            offset,
            len,
            deflate: method == 8,
        });
    }
    parts.sort_unstable_by_key(|p| (p.archive, p.offset));
    Ok(parts)
}

fn client(loopback: bool) -> Result<Client> {
    // Use the same provider as the Tauri updater even when repair runs first.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let builder = Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(120))
        .referer(false)
        .user_agent("Multi-Converter/repair");
    let builder = if loopback {
        builder.no_proxy().redirect(Policy::none())
    } else {
        builder.https_only(true).redirect(Policy::custom(|attempt| {
            if attempt.previous().len() < 5
                && attempt.url().host_str().is_some_and(|host| {
                    host == "github.com" || host.ends_with(".githubusercontent.com")
                })
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
    };
    builder
        .build()
        .map_err(|_| "Repair client unavailable".into())
}

fn fetch(client: &Client, url: &str, start: u64, end: u64) -> Result<Vec<u8>> {
    if end <= start || end - start > MAX_REQUEST {
        return Err("Invalid bounds".into());
    }
    let range = format!("{start}-{}", end - 1);
    let response = client
        .get(url)
        .header(RANGE, format!("bytes={range}"))
        .header("Accept-Encoding", "identity")
        .send()
        .map_err(|_| "Network unavailable")?;
    let header = response
        .headers()
        .get(CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if response.status() != 206
        || !header.starts_with(&format!("bytes {range}/"))
        || response
            .content_length()
            .is_some_and(|len| len != end - start)
    {
        return Err("Component unavailable".into());
    }
    let mut data = Vec::with_capacity((end - start) as usize);
    response
        .take(end - start + 1)
        .read_to_end(&mut data)
        .map_err(|_| "Incomplete response")?;
    if data.len() as u64 != end - start {
        return Err("Incomplete transfer".into());
    }
    Ok(data)
}

// An optional local, already staged development profile can serve the
// unpublished supplement. Never accept a path from IPC or a download.
fn staged_source() -> Option<PathBuf> {
    let path = dirs::data_local_dir()?.join("com.multiconverter.desktop/repair-source.txt");
    let base = PathBuf::from(std::fs::read_to_string(path).ok()?.trim());
    if !base.is_absolute()
        || !matches!(base.components().next()?,std::path::Component::Prefix(p)
        if matches!(p.kind(),std::path::Prefix::Disk(_)))
    {
        return None;
    }
    Some(base)
}
fn local(root: &Path, base: &Path, item: &Entry) -> io::Result<()> {
    let source = if let Some(name) = item.name.strip_prefix("ocr/native-v1/") {
        base.join("bundled-engine-profiles/windows-x64/native-system/ocr")
            .join(name)
    } else if let Some(name) = item.name.strip_prefix("engines/libreoffice/compatible/") {
        base.join("bundled-engine-profiles/windows-x64/v3/libreoffice")
            .join(name)
    } else if let Some(name) = item.name.strip_prefix("engines/") {
        base.join("bundled-engines").join(name)
    } else {
        return Err(io::ErrorKind::NotFound.into());
    };
    replace(root, item, File::open(source)?)
}

fn apply(root: &Path, part: &Part, bytes: &[u8]) -> io::Result<()> {
    if part.deflate {
        replace(root, &part.item, DeflateDecoder::new(bytes))
    } else {
        replace(root, &part.item, bytes)
    }
}

fn group_end(parts: &[Part]) -> usize {
    let start = parts[0].offset;
    let mut end = start + parts[0].len;
    let mut count = 1;
    for part in &parts[1..] {
        // Coalesce adjacent broken members separated only by short ZIP headers.
        if part.archive != parts[0].archive
            || part.item.id != parts[0].item.id
            || part.offset < end
            || part.offset - end > 256
            || part.offset + part.len - start > 8 * 1024 * 1024
        {
            break;
        }
        end = part.offset + part.len;
        count += 1;
    }
    count
}

pub(super) fn repair(root: &Path, inventory: &str) -> Result<RepairReport> {
    let missing = missing(root, inventory, INDEX)?;
    #[cfg(not(debug_assertions))]
    {
        let ids: BTreeSet<_> = missing.iter().map(|p| p.item.id.to_owned()).collect();
        *super::BLOCKED.write().map_err(|e| e.to_string())? = ids.into_iter().collect();
    }
    run(root, missing)
}

fn run(root: &Path, parts: Vec<Part>) -> Result<RepairReport> {
    let mut report = RepairReport {
        selective_repair: true,
        ..Default::default()
    };
    if parts.is_empty() {
        return Ok(report);
    }
    let mut failed = BTreeSet::new();
    let mut restored = BTreeSet::new();
    let mut unavailable = BTreeSet::new();
    let remote = client(false)?;
    // Localhost-only mirror for testing the staged profile before publication.
    let mirror = std::env::var("MULTI_CONVERTER_REPAIR_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok());
    let local_client = mirror.map(|_| client(true)).transpose()?;
    let source = staged_source();
    let remaining: Vec<_> = parts
        .into_iter()
        .filter(|part| {
            if part.archive.starts_with("repair-windows-")
                && mirror.is_none()
                && let Some(base) = &source
                && local(root, base, &part.item).is_ok()
            {
                restored.insert(part.item.id.to_owned());
                return false;
            }
            true
        })
        .collect();
    let mut pending = remaining.as_slice();
    while let Some(first) = pending.first() {
        let (group, rest) = pending.split_at(group_end(pending));
        pending = rest;
        let last = group.last().unwrap();
        let profile = first.archive.starts_with("repair-windows-");
        let (client, url) = match (profile, mirror, &local_client) {
            (true, Some(port), Some(client)) => {
                (client, format!("http://127.0.0.1:{port}/{}", first.archive))
            }
            _ => (&remote, format!("{ORIGIN}{}", first.archive)),
        };
        let end = last.offset + last.len;
        let bytes = if first.offset == end {
            Vec::new()
        } else if unavailable.contains(first.archive) {
            failed.insert(first.item.id.to_owned());
            continue;
        } else if let Ok(bytes) = fetch(client, &url, first.offset, end) {
            bytes
        } else {
            failed.insert(first.item.id.to_owned());
            unavailable.insert(first.archive);
            continue;
        };
        report.downloaded_bytes += bytes.len() as u64;
        for part in group {
            let offset = (part.offset - first.offset) as usize;
            if apply(root, part, &bytes[offset..offset + part.len as usize]).is_ok() {
                restored.insert(part.item.id.to_owned());
            } else {
                failed.insert(part.item.id.to_owned());
            }
        }
    }
    report.repaired_resources = restored.difference(&failed).cloned().collect();
    report.damaged_resources = failed.into_iter().collect();
    Ok(report)
}

#[cfg(test)]
mod tests;
