use serde_json::json;
use std::collections::BTreeSet;

// Compile the application modules directly, without linking Tauri or loading user files.
#[path = "../../src-tauri/src/registry"]
mod registry {
    pub mod catalog;
    pub mod contracts;
    pub mod routing;
    pub mod targets;
    pub use catalog::{get_format_by_extension, get_format_by_id};
    pub use contracts::Format;
    pub use targets::get_targets_for_extension;
    #[cfg(test)]
    mod tests;
}
#[path = "../../src-tauri/src/engines/candidates.rs"]
mod candidates;

use registry::{catalog, get_format_by_extension, get_format_by_id, targets};

fn main() {
    let mut extensions = BTreeSet::new();
    let mut ids = BTreeSet::new();
    let mut output = Vec::new();
    for source in catalog::formats() {
        assert!(ids.insert(source.id), "duplicate format {}", source.id);
        for ext in source.extensions {
            assert!(extensions.insert(ext), "duplicate extension {ext}");
            assert_eq!(get_format_by_extension(ext).unwrap().id, source.id);
        }
        let mut routes = Vec::new();
        let mut seen = BTreeSet::new();
        for macos in [false, true] {
            let options = targets::targets_for_platform(source.extension, macos);
            if macos == cfg!(target_os = "macos") {
                assert_eq!(
                    json!(options),
                    json!(registry::get_targets_for_extension(source.extension))
                );
            }
            for option in options {
                let target = get_format_by_id(&option.format).unwrap();
                assert!(
                    seen.insert((macos, target.id)),
                    "duplicate target {}",
                    target.id
                );
                if macos == cfg!(target_os = "macos") {
                    assert_eq!(
                        option.engine,
                        registry::routing::get_engine(&source, &target)
                    );
                }
                let engines = candidates::engine_candidates(
                    &source,
                    target.id,
                    target.category_id,
                    &option.engine,
                );
                assert!(!engines.is_empty() && !engines.contains(&"non-integrated"));
                routes.push(json!({
                    "macos": macos, "target": target.id, "extension": option.extension,
                    "engines": engines, "requiresAll": option.engine == "ffmpeg",
                    "input": match (source.id, target.category_id) {
                        ("gif", "video") => "animated",
                        ("gif", _) => "static",
                        (_, "audio") if source.category_id == "video" => "audio-track",
                        _ => "any",
                    }
                }));
            }
        }
        output.push(json!({
            "id": source.id, "label": source.label, "category": source.category_id,
            "extensions": source.extensions, "compression": targets::supports_compression(source.id),
            "ocr": if source.id == "pdf" { "document" } else if catalog::OCR_IMAGE_FORMATS.contains(&source.id) { "image" } else { "none" },
            "routes": routes,
        }));
    }
    assert!(catalog::OCR_IMAGE_FORMATS.iter().all(|id| ids.contains(id)));
    println!("{}", json!(output));
}
