use super::*;
use serde_json::json;

fn settings() -> VideoSettings {
    serde_json::from_value(json!({
        "codec": "h264", "profile": "high", "rate": "size", "value": 1,
        "audio": "none", "color": "source", "height": 0
    }))
    .unwrap()
}

fn source(duration_seconds: &str) -> Value {
    json!({ "format": { "duration": duration_seconds }, "streams": [
        { "index": 0, "codec_type": "video", "codec_name": "h264",
          "pix_fmt": "yuv420p", "width": 1920, "height": 1080, "r_frame_rate": "30000/1001" },
        { "index": 1, "codec_type": "audio", "codec_name": "aac", "tags": { "language": "fra" } }
    ] })
}

#[test]
fn size_cap_allows_exact_boundary_and_rejects_one_more_byte() {
    let file = tempfile::NamedTempFile::new().unwrap();
    file.as_file().set_len(1_000_000).unwrap();
    assert!(verify_cap(&settings(), file.path()).is_ok());
    file.as_file().set_len(1_000_001).unwrap();
    assert!(verify_cap(&settings(), file.path()).is_err());
}

#[test]
fn impossible_size_budget_and_low_profile_level_are_rejected_in_preflight() {
    let settings = settings();
    assert!(plan(&settings, "mp4", &source("50")).is_ok());
    assert!(plan(&settings, "mp4", &source("300")).is_err());
    let mut level = settings;
    level.rate = "quality".into();
    level.value = 22;
    level.level = "3.1".into();
    assert!(plan(&level, "mp4", &source("5")).is_err());
    level.height = 720;
    assert!(plan(&level, "mp4", &source("5")).is_ok());
}
