use super::*;

#[path = "image/fidelity.rs"]
pub(super) mod fidelity;
#[cfg(test)]
#[path = "image/fidelity_tests.rs"]
mod fidelity_tests;
#[path = "image/ico.rs"]
mod ico;
#[path = "image/ico_png.rs"]
mod ico_png;
#[path = "image/preset_exif.rs"]
mod preset_exif;
#[path = "image/presets.rs"]
pub(super) mod presets;
#[path = "image/svg_resources.rs"]
mod svg_resources;
#[cfg(test)]
#[path = "image/svg_security_tests.rs"]
mod svg_security_tests;

pub(in crate::converters) fn convert_image(
    input_path: &Path,
    output_path: &Path,
    target_format: &str,
    quality: QualityProfile,
    settings: Option<&IcoSettings>,
    progress: impl Fn(u8, &str),
) -> Result<Vec<ConversionWarning>> {
    ensure_integrated_memory_budget(input_path, "image")?;
    progress(18, "Lecture de l'image");
    let (image, profile, exif) = read_integrated_image_with_profile(input_path)?;
    let warnings =
        fidelity::output_warnings(&image, target_format, profile.as_deref(), exif.is_some());

    progress(52, "Encodage de l'image");
    if target_format == "ico"
        && let Some(settings) = settings
    {
        ico::encode(output_path, &image, settings)?;
        progress(88, "Finalisation");
        return Ok(warnings);
    }
    write_image_with_profile(
        output_path,
        image,
        target_format,
        jpeg_quality(target_format, quality)?,
        profile,
        None,
    )?;
    progress(88, "Finalisation");
    Ok(warnings)
}

pub(in crate::converters) fn uses_integrated_image_pipeline(engine_id: &str) -> bool {
    matches!(engine_id, "rust-image" | "resvg" | "image")
}

pub(in crate::converters) fn read_integrated_image(
    input_path: &Path,
) -> Result<::image::DynamicImage> {
    Ok(read_integrated_image_with_profile(input_path)?.0)
}

type DecodedImage = (::image::DynamicImage, Option<Vec<u8>>, Option<Vec<u8>>);

pub(in crate::converters) fn read_integrated_image_with_profile(
    input_path: &Path,
) -> Result<DecodedImage> {
    if input_path
        .extension()
        .and_then(OsStr::to_str)
        .is_some_and(|extension| extension.eq_ignore_ascii_case("svg"))
    {
        Ok((read_svg_image(input_path)?, None, None))
    } else {
        let reader = image::ImageReader::open(input_path)?.with_guessed_format()?;
        if reader.format() == Some(ImageFormat::Ico)
            && let Some(frame) = ico_png::read_frame(input_path)?
        {
            return Ok((frame, None, None));
        }
        let (width, height) = reader.into_dimensions()?;
        ensure_image_dimensions(width, height, "image")?;
        use ::image::ImageDecoder;
        let mut reader = image::ImageReader::open(input_path)?.with_guessed_format()?;
        let mut limits = image::Limits::default();
        limits.max_alloc = Some(256 * 1024 * 1024);
        reader.limits(limits);
        let tiff_profile = if reader.format() == Some(ImageFormat::Tiff) {
            fidelity::tiff_profile(input_path)?
        } else {
            None
        };
        let mut decoder = reader.into_decoder()?;
        let exif = decoder.exif_metadata()?;
        let profile = tiff_profile.or(decoder.icc_profile()?);
        fidelity::check_profile(profile.as_deref())?;
        let orientation = decoder.orientation()?;
        let mut image = ::image::DynamicImage::from_decoder(decoder)?;
        image.apply_orientation(orientation);
        Ok((image, profile, exif))
    }
}

#[cfg(test)]
pub(in crate::converters) fn write_integrated_image(
    output_path: &Path,
    image: ::image::DynamicImage,
    target_format: &str,
) -> Result<()> {
    write_integrated_image_with_quality(output_path, image, target_format, QualityProfile::Balanced)
}

#[cfg(test)]
fn write_integrated_image_with_quality(
    output_path: &Path,
    image: ::image::DynamicImage,
    target_format: &str,
    quality: QualityProfile,
) -> Result<()> {
    write_image_with_profile(
        output_path,
        image,
        target_format,
        jpeg_quality(target_format, quality)?,
        None,
        None,
    )
}

fn jpeg_quality(target: &str, quality: QualityProfile) -> Result<u8> {
    if target == "jpg" {
        quality.jpeg_quality()
    } else {
        Ok(85)
    }
}

fn write_image_with_profile(
    output_path: &Path,
    image: ::image::DynamicImage,
    target_format: &str,
    jpeg_quality: u8,
    profile: Option<Vec<u8>>,
    exif: Option<Vec<u8>>,
) -> Result<()> {
    if target_format == "ico" {
        write_windows_ico(output_path, image)?;
    } else if target_format == "jpg" {
        let grayscale = profile
            .as_deref()
            .is_some_and(|value| value.get(16..20) == Some(b"GRAY"));
        let mut rgba = image.into_rgba8();
        for pixel in rgba.pixels_mut() {
            let alpha = u16::from(pixel[3]);
            for channel in &mut pixel.0[..3] {
                *channel = ((u16::from(*channel) * alpha + 255 * (255 - alpha) + 127) / 255) as u8;
            }
            pixel[3] = 255;
        }
        let pixels = ::image::DynamicImage::ImageRgba8(rgba);
        let pixels = if grayscale {
            ::image::DynamicImage::ImageLuma8(pixels.into_luma8())
        } else {
            ::image::DynamicImage::ImageRgb8(pixels.into_rgb8())
        };
        let mut encoder = ::image::codecs::jpeg::JpegEncoder::new_with_quality(
            File::create(output_path)?,
            jpeg_quality,
        );
        set_exif(&mut encoder, exif)?;
        fidelity::encode_with_profile(pixels, encoder, profile)?;
    } else if matches!(target_format, "png" | "webp" | "tiff") {
        fidelity::encode_profiled_target(output_path, image, target_format, profile, exif)?;
    } else {
        let format = image_format_for_target(target_format)?;
        image.write_to(&mut File::create(output_path)?, format)?;
    }
    Ok(())
}

fn set_exif(encoder: &mut impl image::ImageEncoder, exif: Option<Vec<u8>>) -> Result<()> {
    if let Some(exif) = exif {
        encoder.set_exif_metadata(exif).map_err(|error| {
            ConvertError::Message(format!(
                "Les métadonnées EXIF ne peuvent pas être conservées : {error}"
            ))
        })?;
    }
    Ok(())
}

pub(in crate::converters) fn image_format_for_target(target_format: &str) -> Result<ImageFormat> {
    match target_format {
        "png" => Ok(ImageFormat::Png),
        "jpg" => Ok(ImageFormat::Jpeg),
        "gif" => Ok(ImageFormat::Gif),
        "webp" => Ok(ImageFormat::WebP),
        "tiff" => Ok(ImageFormat::Tiff),
        "bmp" => Ok(ImageFormat::Bmp),
        "ico" => Ok(ImageFormat::Ico),
        _ => Err(ConvertError::Message(format!(
            "Format image {} non supporté par le moteur intégré.",
            target_format.to_uppercase()
        ))),
    }
}

#[cfg(test)]
pub(in crate::converters) fn fit_ico_image(image: ::image::DynamicImage) -> ::image::DynamicImage {
    ::image::DynamicImage::ImageRgba8(ico::fit(&image, 256))
}

pub(in crate::converters) fn write_windows_ico(
    output_path: &Path,
    image: ::image::DynamicImage,
) -> Result<()> {
    ico::encode(
        output_path,
        &image,
        &IcoSettings {
            sizes: vec![256],
            bit_depth: 32,
        },
    )
}

pub(in crate::converters) fn read_svg_image(input_path: &Path) -> Result<::image::DynamicImage> {
    ensure_integrated_memory_budget(input_path, "SVG")?;
    let tree = svg_resources::parse(input_path)?;
    let size = tree.size().to_int_size();
    ensure_image_dimensions(size.width(), size.height(), "SVG")?;
    // tiny-skia plus the owned RGBA image coexist during this copy.
    let peak_bytes = u64::from(size.width()) * u64::from(size.height()) * 8;
    if peak_bytes > 256 * 1024 * 1024 {
        return Err(ConvertError::Message(
            "Ce SVG nécessite trop de mémoire pour le rendu intégré actuel.".to_string(),
        ));
    }
    let mut pixmap = resvg::tiny_skia::Pixmap::new(size.width(), size.height())
        .ok_or_else(|| ConvertError::Message("SVG illisible.".to_string()))?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::default(),
        &mut pixmap.as_mut(),
    );
    let pixels = pixmap
        .pixels()
        .iter()
        .flat_map(|pixel| {
            let color = pixel.demultiply();
            [color.red(), color.green(), color.blue(), color.alpha()]
        })
        .collect();
    let rgba = ::image::RgbaImage::from_raw(size.width(), size.height(), pixels)
        .ok_or_else(|| ConvertError::Message("SVG illisible.".to_string()))?;
    Ok(::image::DynamicImage::ImageRgba8(rgba))
}

pub(in crate::converters) fn ensure_image_dimensions(
    width: u32,
    height: u32,
    label: &str,
) -> Result<()> {
    if width == 0 || height == 0 {
        return Err(ConvertError::Message(format!(
            "Ce fichier {label} a des dimensions invalides."
        )));
    }
    if width > MAX_INTEGRATED_IMAGE_DIMENSION || height > MAX_INTEGRATED_IMAGE_DIMENSION {
        return Err(ConvertError::Message(format!(
            "Ce fichier {label} est trop grand pour le moteur intégré actuel (limite: {} px par côté).",
            MAX_INTEGRATED_IMAGE_DIMENSION
        )));
    }
    let pixels = u64::from(width) * u64::from(height);
    if pixels > MAX_INTEGRATED_IMAGE_PIXELS {
        return Err(ConvertError::Message(format!(
            "Ce fichier {label} est trop grand pour le moteur intégré actuel (limite: {} mégapixels).",
            MAX_INTEGRATED_IMAGE_PIXELS / 1_000_000
        )));
    }
    Ok(())
}
