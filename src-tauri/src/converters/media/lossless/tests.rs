use super::*;
use serde_json::json;

#[test]
fn lossless_video_never_uses_gpu_lossy_audio_or_implicit_pixel_conversion() {
    let probe = json!({"streams":[{"codec_type":"video","pix_fmt":"yuv420p10le"},
        {"codec_type":"audio","codec_name":"pcm_s24le","sample_fmt":"s32","bits_per_raw_sample":"24"}]});
    for target in ["mp4", "mkv", "mov", "avi"] {
        let args = arguments(&probe, target).unwrap();
        assert!(args.windows(2).any(|pair| pair == ["-pix_fmt", "+"]));
        assert!(!args.iter().any(|arg| matches!(
            arg.as_str(),
            "aac" | "libopus" | "-b:a" | "h264_nvenc" | "h264_amf" | "h264_qsv"
        )));
    }
    assert!(arguments(&probe, "webm").is_err());
    assert!(arguments(&probe, "mts").is_err());
}

#[test]
fn lossless_audio_refuses_float_and_32bit_quantization() {
    for (samples, bits) in [("flt", "32"), ("dbl", "64"), ("s32", "32"), ("s32", "0")] {
        let probe = json!({"streams":[{"codec_type":"audio","codec_name":"pcm", "sample_fmt":samples,"bits_per_raw_sample":bits}]});
        for target in ["m4a", "ogg"] {
            assert!(arguments(&probe, target).is_err());
        }
    }
    for codec in ["vorbis", "opus"] {
        let probe = json!({"format":{"format_name":"ogg"},"streams":[{"codec_type":"audio","codec_name":codec,"sample_fmt":"fltp"}]});
        assert!(
            arguments(&probe, "ogg")
                .unwrap()
                .windows(2)
                .any(|pair| pair == ["-codec:a", "copy"])
        );
    }
}

#[test]
fn lossless_m4a_rejects_mp3_that_only_the_mp4_muxer_can_copy() {
    let probe = json!({"streams":[
        {"codec_type":"video","pix_fmt":"yuv420p"},
        {"codec_type":"audio","codec_name":"mp3","sample_fmt":"fltp"}
    ]});
    assert!(arguments(&probe, "m4a").is_err());
    assert!(
        arguments(&probe, "mp4")
            .unwrap()
            .windows(2)
            .any(|pair| pair == ["-codec:a", "copy"])
    );
}

#[test]
fn lossless_cannot_fall_through_to_a_normal_quality_profile() {
    for target in [
        "jpg", "png", "webp", "tiff", "mp3", "aac", "wma", "opus", "ac3", "mp2", "wmv", "mpeg2",
        "ogv", "wav", "flac",
    ] {
        assert!(!supported(target));
        assert!(arguments(&json!({"streams":[]}), target).is_err());
    }
    assert!(QualityProfile::Lossless.jpeg_quality().is_err());
    assert!(QualityProfile::Lossless.pdf_dpi().is_err());
    assert!(quality::audio_arguments(vec![], "m4a", QualityProfile::Lossless).is_err());
    assert!(quality::video_arguments(vec![], QualityProfile::Lossless).is_err());
}

#[test]
fn pixel_capability_list_is_exact_and_dynamic_formats_require_a_real_probe() {
    assert_eq!(
        listed_formats(b"Video\n   Supported pixel formats: yuv420p10le  gbrp\r\nOptions: test"),
        ["yuv420p10le", "gbrp"]
    );
    assert!(listed_formats(b"Encoder libvpx-vp9\n").is_empty());
    assert!(!probe_vp9(Path::new("unused"), "yuv420p,scale=32:32"));
}

#[test]
#[ignore = "requires bundled FFmpeg"]
fn bundled_vp9_encodes_exact_pixels() {
    let path = engines::resolve_tool(None, "ffmpeg").expect("bundled FFmpeg");
    assert!(probe_vp9(&path, "yuv420p"));
    let high_depth = probe_vp9(&path, "yuv420p10le");
    assert_eq!(EncoderFormats::default().vp9_high_depth(None), high_depth);
    // The pinned Apple Silicon build only encodes profile 0. The native
    // matrix requires profile 2 on every other binary and tests both paths.
    assert!(high_depth || cfg!(target_os = "macos"));
    assert!(!probe_vp9(&path, "rgb24"));
}
