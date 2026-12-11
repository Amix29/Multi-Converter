use super::*;
use crate::converters::presets::{ImageColor, invalid};
use image::{DynamicImage, ImageBuffer};
use moxcms::{ColorProfile, Layout, TransformOptions};

pub(in crate::converters) fn validate(
    app: &AppHandle,
    input: &Path,
    target: &str,
    settings: &ExportSettings,
) -> Result<()> {
    let ExportSettings::Image {
        max_width,
        max_height,
        depth,
        quality,
        keep_exif,
        ..
    } = *settings
    else {
        unreachable!()
    };
    if max_width > 16384
        || max_height > 16384
        || !matches!(depth, 0 | 8 | 16)
        || matches!(target, "jpg" | "webp") && depth == 16
        || matches!(target, "jpg" | "webp") && !(1..=100).contains(&quality)
        || target == "tiff" && keep_exif
    {
        return Err(invalid(
            "Dimensions, profondeur, qualité ou métadonnées incompatibles avec la sortie.",
        ));
    }
    ensure_integrated_memory_budget(input, "image")?;
    if target == "webp" && quality < 100 {
        engine_path(app, "libvips")?;
    }
    fidelity::ensure_single_image(input)
}

pub(in crate::converters) fn convert(
    app: &AppHandle,
    job: &ConversionJob,
    input: &Path,
    output: &Path,
    settings: &ExportSettings,
) -> Result<Vec<ConversionWarning>> {
    let ExportSettings::Image {
        max_width,
        max_height,
        depth,
        quality,
        color,
        keep_exif,
        strip_location,
    } = *settings
    else {
        unreachable!()
    };
    let target = &job.target_format;
    emit_progress(app, &job.id, 18, "Lecture de l’image");
    let (mut pixels, mut profile, mut exif) = read_integrated_image_with_profile(input)?;
    let mut warnings = fidelity::output_warnings(
        &pixels,
        target,
        profile.as_deref(),
        !keep_exif && exif.is_some(),
    );
    if target == "jpg" && pixels.color().has_alpha() {
        warnings.push(ConversionWarning {
            code: "image-alpha-matte".into(),
            message: "La transparence est aplatie sur un fond blanc.".into(),
            page_number: None,
        });
    }
    let depth = match (target.as_str(), depth) {
        ("jpg" | "webp", _) => 8,
        (_, depth) => depth,
    };
    let input_depth = pixels.color().bits_per_pixel() / u16::from(pixels.color().channel_count());
    if color == ImageColor::Srgb {
        let destination = ColorProfile::new_srgb();
        if let Some(icc) = profile.take() {
            pixels = transform(
                pixels,
                &icc,
                &destination,
                depth == 16 || depth == 0 && input_depth > 8,
            )?;
        }
        profile = Some(destination.encode().map_err(cms_error)?);
        if matches!(
            pixels,
            DynamicImage::ImageLuma8(_)
                | DynamicImage::ImageLumaA8(_)
                | DynamicImage::ImageLuma16(_)
                | DynamicImage::ImageLumaA16(_)
        ) {
            pixels = with_depth(pixels, depth == 16 || depth == 0 && input_depth > 8, false);
        }
    }
    if depth != 0 && input_depth != u16::from(depth) {
        let grayscale = matches!(pixels.color().channel_count(), 1 | 2);
        pixels = with_depth(pixels, depth == 16, grayscale);
    }
    let width = if max_width == 0 {
        pixels.width()
    } else {
        max_width.min(pixels.width())
    };
    let height = if max_height == 0 {
        pixels.height()
    } else {
        max_height.min(pixels.height())
    };
    if width < pixels.width() || height < pixels.height() {
        pixels = pixels.resize(width, height, FilterType::Lanczos3);
    }
    if !keep_exif {
        exif = None;
    } else if strip_location {
        exif = exif
            .as_deref()
            .map(super::preset_exif::capture_metadata)
            .transpose()?
            .flatten();
    } else if let Some(exif) = exif.as_mut() {
        let _ = image::metadata::Orientation::remove_from_exif_chunk(exif);
    }
    check_cancelled(&job.id)?;
    emit_progress(app, &job.id, 52, "Encodage de l’image");
    if target == "webp" && quality < 100 {
        let temp = crate::private_temp::builder("mc-webp-preset-").tempdir()?;
        let normalized = temp.path().join("normalized.png");
        write_image_with_profile(&normalized, pixels, "png", 85, profile, exif)?;
        run_external_command_with_progress(
            engine_command(&engine_path(app, "libvips")?)
                .arg("webpsave")
                .arg(&normalized)
                .arg(output)
                .args(["--Q", &quality.to_string(), "--alpha-q", "100"]),
            "libvips",
            Duration::from_secs(180),
            ExternalCommandProgress {
                app,
                job_id: &job.id,
                phase: "Encodage WebP",
                start: 52,
                max: 88,
            },
        )?;
    } else {
        // TIFF has no generic encoder for grayscale+alpha.
        if target == "tiff" && matches!(pixels.color().channel_count(), 2) {
            if profile
                .as_deref()
                .is_some_and(|icc| icc.get(16..20) == Some(b"GRAY"))
            {
                return Err(invalid(
                    "Pour conserver la transparence en TIFF, convertissez le profil gris en sRGB.",
                ));
            }
            pixels = with_depth(pixels, depth == 16 || depth == 0 && input_depth > 8, false);
        }
        write_image_with_profile(output, pixels, target, quality, profile, exif)?;
    }
    Ok(warnings)
}

fn with_depth(image: DynamicImage, high: bool, grayscale: bool) -> DynamicImage {
    match (high, grayscale, image.color().has_alpha()) {
        (true, true, true) => DynamicImage::ImageLumaA16(image.into_luma_alpha16()),
        (true, true, false) => DynamicImage::ImageLuma16(image.into_luma16()),
        (true, false, true) => DynamicImage::ImageRgba16(image.into_rgba16()),
        (true, false, false) => DynamicImage::ImageRgb16(image.into_rgb16()),
        (false, true, true) => DynamicImage::ImageLumaA8(image.into_luma_alpha8()),
        (false, true, false) => DynamicImage::ImageLuma8(image.into_luma8()),
        (false, false, true) => DynamicImage::ImageRgba8(image.into_rgba8()),
        (false, false, false) => DynamicImage::ImageRgb8(image.into_rgb8()),
    }
}

fn cms_error(error: moxcms::CmsError) -> ConvertError {
    invalid(&format!(
        "Impossible de convertir le profil couleur en sRGB : {error}"
    ))
}

fn transform(
    image: DynamicImage,
    icc: &[u8],
    destination: &ColorProfile,
    high: bool,
) -> Result<DynamicImage> {
    let profile = ColorProfile::new_from_slice(icc).map_err(cms_error)?;
    let grayscale = icc.get(16..20) == Some(b"GRAY");
    let alpha = image.color().has_alpha();
    let from = match (grayscale, alpha) {
        (true, true) => Layout::GrayAlpha,
        (true, false) => Layout::Gray,
        (false, true) => Layout::Rgba,
        (false, false) => Layout::Rgb,
    };
    let to = if alpha { Layout::Rgba } else { Layout::Rgb };
    let (width, height) = (image.width(), image.height());
    let len = width as usize * height as usize * if alpha { 4 } else { 3 };
    let input = with_depth(image, high, grayscale);
    if high {
        let mut output = vec![0_u16; len];
        let image::FlatSamples { samples, .. } =
            input.as_flat_samples_u16().expect("16-bit pixels");
        profile
            .create_transform_16bit(from, destination, to, TransformOptions::default())
            .and_then(|transform| transform.transform(samples, &mut output))
            .map_err(cms_error)?;
        Ok(if alpha {
            DynamicImage::ImageRgba16(ImageBuffer::from_raw(width, height, output).expect("RGBA"))
        } else {
            DynamicImage::ImageRgb16(ImageBuffer::from_raw(width, height, output).expect("RGB"))
        })
    } else {
        let mut output = vec![0_u8; len];
        profile
            .create_transform_8bit(from, destination, to, TransformOptions::default())
            .and_then(|transform| transform.transform(input.as_bytes(), &mut output))
            .map_err(cms_error)?;
        Ok(if alpha {
            DynamicImage::ImageRgba8(ImageBuffer::from_raw(width, height, output).expect("RGBA"))
        } else {
            DynamicImage::ImageRgb8(ImageBuffer::from_raw(width, height, output).expect("RGB"))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_p3_to_srgb_transforms_color_and_preserves_16_bit_alpha() {
        let destination = ColorProfile::new_srgb();
        let profile = ColorProfile::new_display_p3().encode().unwrap();
        let pixel = image::Rgba([50_000, 28_000, 13_000, 17_321]);
        let source = DynamicImage::ImageRgba16(ImageBuffer::from_pixel(1, 1, pixel));
        let converted = transform(source, &profile, &destination, true)
            .unwrap()
            .into_rgba16();
        let result = converted.get_pixel(0, 0).0;
        assert_ne!(&result[..3], &pixel.0[..3]);
        assert_eq!(result[3], pixel.0[3]);
    }
}
