use image::{GenericImageView, ImageFormat};
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};

const MAX_SOURCE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_IMAGE_PIXELS: u64 = 120_000_000;
const MAX_IMAGE_SIDE: u32 = 32_768;

pub(super) struct PreparedImage {
    _temp: tempfile::TempDir,
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
}

pub(super) fn prepare_image(path: &str) -> Result<PreparedImage, String> {
    if path.starts_with("http://") || path.starts_with("https://") {
        return Err("OCR_REMOTE_SOURCE:Les sources distantes sont interdites.".to_string());
    }
    let source = Path::new(path);
    let mut image = decode_local_image(source, false)?;
    image = apply_exif_orientation(source, image);
    let (width, height) = image.dimensions();
    validate_dimensions(width, height)?;
    flatten_transparency(&mut image);

    let temp = crate::private_temp::builder("multi-converter-ocr-image-")
        .tempdir()
        .map_err(|error| error.to_string())?;
    let normalized = temp.path().join("input.png");
    image
        .save_with_format(&normalized, ImageFormat::Png)
        .map_err(|error| format!("OCR_IMAGE_NORMALIZE:{error}"))?;
    Ok(PreparedImage {
        _temp: temp,
        path: normalized,
        width,
        height,
    })
}

/// Readers may discard alpha when decoding the normalized PNG. Composite in
/// the existing buffer so hidden RGB cannot erase text or introduce glyphs.
fn flatten_transparency(image: &mut image::DynamicImage) {
    use image::DynamicImage::*;
    match image {
        ImageRgba8(buf) => composite::<4, _>(buf.as_mut(), u8::MAX),
        ImageLumaA8(buf) => composite::<2, _>(buf.as_mut(), u8::MAX),
        ImageRgba16(buf) => composite::<4, _>(buf.as_mut(), u16::MAX),
        ImageLumaA16(buf) => composite::<2, _>(buf.as_mut(), u16::MAX),
        _ => {}
    }
}

fn composite<const N: usize, T: Copy + Into<u32> + TryFrom<u32>>(samples: &mut [T], full: T) {
    let max: u32 = full.into();
    if samples.chunks_exact(N).all(|p| p[N - 1].into() == max) {
        return;
    }

    // Choose the opposite background for light lettering. Weight luma by
    // coverage so invisible colors have no vote, including on antialiased edges.
    // At 120 MP even 16-bit luma times 16-bit alpha fits in u64 after summing.
    let (mut coverage, mut light) = (0_u64, 0_u64);
    for p in samples.chunks_exact(N) {
        let alpha: u32 = p[N - 1].into();
        let alpha = u64::from(alpha);
        if alpha == 0 {
            continue;
        }
        let luma: u32 = if N == 2 {
            p[0].into()
        } else {
            (77 * p[0].into() + 150 * p[1].into() + 29 * p[2].into() + 128) >> 8
        };
        coverage += alpha;
        light += alpha * u64::from(luma);
    }
    let background = if 2 * light > coverage * u64::from(max) {
        0
    } else {
        max
    };
    for p in samples.chunks_exact_mut(N) {
        let alpha: u32 = p[N - 1].into();
        if alpha == max {
            continue;
        }
        for channel in &mut p[..N - 1] {
            let value = ((*channel).into() * alpha + background * (max - alpha) + max / 2) / max;
            *channel = T::try_from(value).unwrap_or(full);
        }
        p[N - 1] = full;
    }
}

/// PDFium and the image mask produce local PNGs in our private job
/// directory. Reuse those pixels after the same size, format and decoder
/// checks as a standalone import. User files still go through EXIF and
/// a separate normalized copy before they reach the worker.
pub(super) fn decode_rendered_page(source: &Path) -> Result<image::DynamicImage, String> {
    decode_local_image(source, true)
}

fn decode_local_image(source: &Path, rendered: bool) -> Result<image::DynamicImage, String> {
    if !source.is_absolute() || !source.is_file() {
        return Err("OCR_SOURCE_INVALID:Le fichier image est introuvable.".to_string());
    }
    validate_size(source)?;
    let reader = image::ImageReader::open(source)
        .map_err(|_| "OCR_IMAGE_CORRUPT:L’image est illisible.".to_string())?
        .with_guessed_format()
        .map_err(|_| "OCR_IMAGE_CORRUPT:L’image est illisible.".to_string())?;
    let format = reader
        .format()
        .ok_or_else(|| "OCR_IMAGE_TYPE:Le type réel de l’image est inconnu.".to_string())?;
    if !crate::registry::OCR_IMAGE_FORMATS
        .iter()
        .any(|id| ImageFormat::from_extension(id) == Some(format))
    {
        return Err("OCR_IMAGE_TYPE:Ce format d’image n’est pas pris en charge.".to_string());
    }
    if rendered && format != ImageFormat::Png {
        return Err("OCR_IMAGE_TYPE:Expected a local PDF raster in PNG format.".into());
    }
    // Check dimensions before allocating decoded pixels, including reader previews.
    let dimensions = image::ImageReader::open(source)
        .map_err(|e| e.to_string())?
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .into_dimensions()
        .map_err(|e| format!("OCR_IMAGE_CORRUPT:{e}"))?;
    validate_dimensions(dimensions.0, dimensions.1)?;
    let image = reader
        .decode()
        .map_err(|_| "OCR_IMAGE_CORRUPT:L’image est corrompue ou incomplète.".to_string())?;
    validate_dimensions(image.width(), image.height())?;
    Ok(image)
}

pub(super) fn validate_size(source: &Path) -> Result<(), String> {
    let metadata = source.metadata().map_err(|error| error.to_string())?;
    if metadata.len() > MAX_SOURCE_BYTES {
        return Err("OCR_SOURCE_LIMIT:L’image dépasse 128 Mio.".to_string());
    }
    Ok(())
}

fn validate_dimensions(width: u32, height: u32) -> Result<(), String> {
    if width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE {
        return Err("OCR_IMAGE_DIMENSION:L’image dépasse 32 768 px par côté.".to_string());
    }
    if u64::from(width) * u64::from(height) > MAX_IMAGE_PIXELS {
        return Err("OCR_IMAGE_PIXELS:L’image dépasse 120 mégapixels.".to_string());
    }
    Ok(())
}

fn apply_exif_orientation(path: &Path, image: image::DynamicImage) -> image::DynamicImage {
    let orientation = File::open(path)
        .ok()
        .and_then(|file| {
            exif::Reader::new()
                .read_from_container(&mut BufReader::new(file))
                .ok()
        })
        .and_then(|exif| {
            exif.get_field(exif::Tag::Orientation, exif::In::PRIMARY)
                .and_then(|field| field.value.get_uint(0))
        })
        .unwrap_or(1);
    match orientation {
        2 => image.fliph(),
        3 => image.rotate180(),
        4 => image.flipv(),
        5 => image.rotate90().fliph(),
        6 => image.rotate90(),
        7 => image.rotate270().fliph(),
        8 => image.rotate270(),
        _ => image,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    use sha2::{Digest, Sha256};
    use std::fs;

    #[test]
    fn transparent_png_keeps_light_and_dark_ink_when_reader_discards_alpha() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("letters.png");
        for (ink, background, edge) in [(0_u8, 255, 127), (255, 0, 128)] {
            let image = image::RgbaImage::from_fn(11, 5, |x, _| match x {
                4 => image::Rgba([ink, ink, ink, 128]),
                5 => image::Rgba([ink, ink, ink, 255]),
                6 => image::Rgba([ink, ink, ink, 0]),
                _ => image::Rgba([background, background, background, 0]),
            });
            image.save(&source).unwrap();
            let original = fs::read(&source).unwrap();
            let prepared = prepare_image(&source.to_string_lossy()).unwrap();
            let normalized = image::open(&prepared.path).unwrap();
            assert!(normalized.to_rgba8().pixels().all(|p| p[3] == 255));
            let rgb = normalized.into_rgb8();
            assert_eq!(rgb.dimensions(), (11, 5));
            for (x, expected) in [(0, background), (4, edge), (5, ink), (6, background)] {
                assert_eq!(rgb.get_pixel(x, 2).0, [expected; 3]);
            }
            assert_eq!(fs::read(&source).unwrap(), original);
        }
    }

    #[test]
    fn alpha_normalization_preserves_depth_and_opaque_pixels_in_place() {
        let mut opaque = [9_u8, 77, 203, 255, 10, 90, 120, 255];
        let original = opaque;
        composite::<4, _>(&mut opaque, u8::MAX);
        assert_eq!(opaque, original);
        let mut gray = [0_u16, 0, 0, 32768, 0, u16::MAX];
        composite::<2, _>(&mut gray, u16::MAX);
        assert_eq!(gray, [65535, 65535, 32767, 65535, 0, 65535]);
        let mut white = [65535_u16, 65535, 65535, 65534, 33, 99, 88, 0];
        composite::<4, _>(&mut white, u16::MAX);
        assert_eq!(white, [65534, 65534, 65534, 65535, 0, 0, 0, 65535]);
        let mut blank = [33_u8, 0, 170, 0];
        composite::<2, _>(&mut blank, u8::MAX);
        assert_eq!(blank, [255; 4]);
    }

    #[test]
    fn image_limits_are_enforced_before_inference() {
        assert!(validate_dimensions(32_769, 1).is_err());
        assert!(validate_dimensions(20_000, 10_000).is_err());
        assert!(validate_dimensions(4_000, 3_000).is_ok());
    }

    #[test]
    fn five_supported_image_formats_are_normalized_without_touching_sources() {
        let temp = tempfile::tempdir().unwrap();
        let image = image::DynamicImage::new_rgb8(24, 16);
        for (extension, format) in [
            ("png", ImageFormat::Png),
            ("jpg", ImageFormat::Jpeg),
            ("webp", ImageFormat::WebP),
            ("tiff", ImageFormat::Tiff),
            ("bmp", ImageFormat::Bmp),
        ] {
            let source = temp.path().join(format!("fixture.{extension}"));
            image.save_with_format(&source, format).unwrap();
            let original = fs::read(&source).unwrap();
            let prepared = prepare_image(&source.to_string_lossy()).unwrap();
            assert_eq!((prepared.width, prepared.height), (24, 16));
            assert_eq!(fs::read(&source).unwrap(), original);
            assert_eq!(
                image::ImageReader::open(&prepared.path)
                    .unwrap()
                    .with_guessed_format()
                    .unwrap()
                    .format(),
                Some(ImageFormat::Png)
            );
        }
    }

    #[test]
    fn phase_6_manifest_image_formats_are_normalized_without_touching_sources() {
        let repository = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("repository root");
        let manifest_path = repository.join("tests/fixtures/ocr/corpus-manifest.json");
        let manifest: Value = serde_json::from_slice(&fs::read(manifest_path).unwrap()).unwrap();
        let fixtures = manifest["cases"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|entry| entry["kind"] == "rust-normalization")
            .collect::<Vec<_>>();
        assert_eq!(fixtures.len(), 5);

        let output_dir =
            std::env::var_os("MULTI_CONVERTER_OCR_NORMALIZED_OUTPUT").map(PathBuf::from);
        for fixture in fixtures {
            let source = repository.join(fixture["input"].as_str().unwrap());
            let original = fs::read(&source).unwrap();
            let source_sha256 = format!("{:x}", Sha256::digest(&original));
            assert_eq!(source_sha256, fixture["sha256"].as_str().unwrap());
            let prepared = prepare_image(&source.to_string_lossy()).unwrap();
            assert_eq!(fs::read(&source).unwrap(), original);
            assert_eq!(
                image::ImageReader::open(&prepared.path)
                    .unwrap()
                    .with_guessed_format()
                    .unwrap()
                    .format(),
                Some(ImageFormat::Png)
            );
            if let Some(directory) = &output_dir {
                let name = Path::new(source.file_name().unwrap()).with_extension("png");
                let mut target = File::create_new(directory.join(name)).unwrap();
                std::io::copy(&mut File::open(&prepared.path).unwrap(), &mut target).unwrap();
            }
        }
    }

    #[test]
    fn remote_and_corrupt_sources_are_rejected() {
        assert!(matches!(
            prepare_image("https://example.invalid/image.png"),
            Err(error) if error.starts_with("OCR_REMOTE_SOURCE:")
        ));
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("corrupt.png");
        fs::write(&source, b"not an image").unwrap();
        assert!(prepare_image(&source.to_string_lossy()).is_err());
    }
}
