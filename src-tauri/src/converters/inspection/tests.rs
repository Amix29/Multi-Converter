use super::*;

#[test]
fn preview_preserves_aspect_ratio_and_contains_only_a_bounded_png() {
    let small = encode_preview(::image::DynamicImage::new_rgb8(24, 16)).unwrap();
    assert_eq!((small.width, small.height), (24, 16));
    let preview = encode_preview(::image::DynamicImage::new_rgb8(2400, 3600)).unwrap();
    assert_eq!((preview.width, preview.height), (600, 900));
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(
            preview
                .image
                .strip_prefix("data:image/png;base64,")
                .unwrap(),
        )
        .unwrap();
    let decoded = ::image::load_from_memory(&bytes).unwrap();
    assert_eq!((decoded.width(), decoded.height()), (600, 900));
    assert!(bytes.len() < 8 * 1024 * 1024);
}

#[test]
fn invalid_sources_and_injected_output_directories_are_rejected() {
    assert!(source("https://example.invalid/image.png").is_err());
    assert!(source("relative.png").is_err());
    let value = serde_json::json!({"id":"size-test", "inputPath":"image.png", "targetFormat":"jpg", "outputDir":"somewhere"});
    assert!(serde_json::from_value::<SizeRequest>(value).is_err());
}

#[test]
fn duration_and_extrapolation_reject_unknown_nan_and_overflow() {
    for text in ["N/A", "NaN", "inf", "0", "-3", "31536000"] {
        assert_eq!(sample::parse_duration(text), None);
    }
    assert_eq!(sample::parse_duration(" 12.5\n"), Some(12.5));
    assert_eq!(sample::extrapolate(1000, 2.0, 20.0), Some(10000));
    assert_eq!(sample::extrapolate(1000, 0.0, 20.0), None);
    assert_eq!(sample::extrapolate(1000, 3.0, 2.0), None);
    assert_eq!(sample::extrapolate(u64::MAX, 1.0, 1e20), None);
}
