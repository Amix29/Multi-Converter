//! Range requests for individual ZIP entries. No remote manifest, paths or
//! compression flags are trusted. A whole-archive 200 is deliberately rejected.
use super::http::{MAX_REQUEST, client, fetch};
use super::{Entry, RepairReport, entry, healthy, replace};
use flate2::read::DeflateDecoder;
use std::{
    collections::{BTreeMap, BTreeSet},
    io,
    path::Path,
};

const INDEX: &str = include_str!("../../../../tools/windows-footprint/repair-index.tsv");
const ORIGIN: &str = "https://github.com/Amix29/Multi-Converter/releases/download/";
type Result<T> = std::result::Result<T, String>;

struct Part<'a> {
    item: Entry<'a>,
    archive: &'static str,
    offset: u64,
    len: u64,
    deflate: bool,
}

fn selected(id: &str, scope: Option<crate::engines::RepairScope>) -> bool {
    use crate::engines::RepairScope::*;
    scope.is_none_or(|group| {
        group
            == match id {
                "ocr" | "pdfium" | "libvips" => Reader,
                "ffmpeg" | "ffprobe" => Media,
                _ => Documents,
            }
    })
}

#[cfg(not(debug_assertions))]
pub(super) fn update_blocked(
    scope: Option<crate::engines::RepairScope>,
    ids: impl Iterator<Item = String>,
) -> Result<()> {
    let mut blocked = super::BLOCKED.write().map_err(|e| e.to_string())?;
    blocked.retain(|id| !selected(id, scope));
    blocked.extend(ids);
    Ok(())
}

fn missing<'a>(
    root: &Path,
    inventory: &'a str,
    index: &'static str,
    scope: Option<crate::engines::RepairScope>,
) -> Result<Vec<Part<'a>>> {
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
        if !selected(item.id, scope) || healthy(root, &item) {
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

pub(super) fn repair(
    root: &Path,
    inventory: &str,
    scope: Option<crate::engines::RepairScope>,
) -> Result<RepairReport> {
    let missing = missing(root, inventory, INDEX, scope)?;
    #[cfg(not(debug_assertions))]
    {
        let ids: BTreeSet<_> = missing.iter().map(|p| p.item.id.to_owned()).collect();
        update_blocked(scope, ids.into_iter())?;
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
    let mut pending = parts.as_slice();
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
