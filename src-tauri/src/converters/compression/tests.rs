use super::*;

#[test]
fn compression_profiles_reduce_color_precision_without_resizing_or_changing_alpha() {
    let source =
        ::image::DynamicImage::ImageRgba8(::image::ImageBuffer::from_fn(256, 1, |x, _| {
            ::image::Rgba([x as u8, 255 - x as u8, x as u8, x as u8])
        }));
    let mut errors = Vec::new();
    for (quality, bound) in [
        (QualityProfile::Compact, 4),
        (QualityProfile::Balanced, 2),
        (QualityProfile::High, 1),
        (QualityProfile::Lossless, 0),
    ] {
        let mut output = source.clone();
        quantization::apply(&mut output, quality).unwrap();
        assert_eq!(
            (output.width(), output.height(), output.color()),
            (source.width(), source.height(), source.color())
        );
        let mut error = 0u64;
        for (before, after) in source
            .as_bytes()
            .chunks_exact(4)
            .zip(output.as_bytes().chunks_exact(4))
        {
            assert_eq!(before[3], after[3]);
            for channel in 0..3 {
                let delta = before[channel].abs_diff(after[channel]);
                assert!(delta <= bound);
                error += u64::from(delta);
            }
        }
        errors.push(error);
    }
    assert!(errors.windows(2).all(|pair| pair[0] > pair[1]));
}

#[test]
fn image_lossless_verification_detects_low_bits_and_alpha_changes() {
    let root = tempfile::tempdir().unwrap();
    let input = root.path().join("source.png");
    let output = root.path().join("output.png");
    let image = ::image::ImageBuffer::from_pixel(4, 4, ::image::Rgba([1000u16, 2000, 3000, 65000]));
    image.save(&input).unwrap();
    image.save(&output).unwrap();
    verify_image(&input, &output).unwrap();
    for channel in [0, 3] {
        let mut altered = image.clone();
        altered.get_pixel_mut(0, 0)[channel] += 1;
        altered.save(&output).unwrap();
        assert!(verify_image(&input, &output).is_err());
    }
}

#[test]
fn compression_never_publishes_equal_or_larger_reencodings() {
    let root = tempfile::tempdir().unwrap();
    let input = root.path().join("input.png");
    fs::write(&input, b"original bytes").unwrap();
    let before = fs::metadata(&input).unwrap();
    for candidate in [
        b"larger output candidate".as_slice(),
        b"same byte size".as_slice(),
        b"small".as_slice(),
    ] {
        let output = root.path().join("candidate.png");
        fs::write(&output, candidate).unwrap();
        let mut warnings = vec![];
        keep_smaller(&input, &output, &before, &mut warnings).unwrap();
        assert_eq!(fs::read(&input).unwrap(), b"original bytes");
        assert!(fs::metadata(&output).unwrap().len() <= before.len());
        if candidate.len() >= before.len() as usize {
            assert_eq!(fs::read(&output).unwrap(), b"original bytes");
            assert_eq!(warnings[0].code, "compression-no-gain");
        } else {
            assert_eq!(fs::read(&output).unwrap(), candidate);
            assert!(warnings.is_empty());
        }
    }
}

#[test]
fn compression_rejects_changed_sources_and_format_changes() {
    let root = tempfile::tempdir().unwrap();
    let input = root.path().join("input");
    let output = root.path().join("output");
    fs::write(&input, b"original").unwrap();
    let before = fs::metadata(&input).unwrap();
    fs::write(&input, b"modified original").unwrap();
    fs::write(&output, b"small").unwrap();
    assert!(keep_smaller(&input, &output, &before, &mut vec![]).is_err());
    assert!(validate("png", "jpg", MediaMode::Convert).is_err());
    assert!(validate("mp4", "mp4", MediaMode::Copy).is_err());
    assert!(validate("bmp", "bmp", MediaMode::Convert).is_err());
    assert!(validate("png", "png", MediaMode::Convert).is_ok());
}
