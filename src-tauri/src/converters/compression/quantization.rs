use super::*;

/// Reduce color precision, never dimensions or alpha. Unlike an indexed
/// palette, this keeps full-color PNG/TIFF and their 16-bit sample depth.
pub(super) fn apply(image: &mut ::image::DynamicImage, quality: QualityProfile) -> Result<()> {
    let step = match quality {
        QualityProfile::Compact => 8,
        QualityProfile::Balanced => 4,
        QualityProfile::High => 2,
        QualityProfile::Lossless => return Ok(()),
    };
    use ::image::DynamicImage::*;
    match image {
        ImageLuma8(buffer) => samples(buffer.as_mut(), 1, 1, step, 255),
        ImageLumaA8(buffer) => samples(buffer.as_mut(), 2, 1, step, 255),
        ImageRgb8(buffer) => samples(buffer.as_mut(), 3, 3, step, 255),
        ImageRgba8(buffer) => samples(buffer.as_mut(), 4, 3, step, 255),
        ImageLuma16(buffer) => samples(buffer.as_mut(), 1, 1, step, 65535),
        ImageLumaA16(buffer) => samples(buffer.as_mut(), 2, 1, step, 65535),
        ImageRgb16(buffer) => samples(buffer.as_mut(), 3, 3, step, 65535),
        ImageRgba16(buffer) => samples(buffer.as_mut(), 4, 3, step, 65535),
        _ => return Err(ConvertError::Message("Choisissez Sans perte pour compresser cette image à virgule flottante sans réduire sa précision.".into())),
    }
    Ok(())
}

fn samples<T: Copy + Into<u32> + TryFrom<u32>>(
    values: &mut [T],
    channels: usize,
    colors: usize,
    step: u32,
    max: u32,
) {
    for pixel in values.chunks_exact_mut(channels) {
        for sample in &mut pixel[..colors] {
            let rounded = ((Into::<u32>::into(*sample) + step / 2) / step * step).min(max);
            // The rounded value is clamped to the destination type's range.
            *sample = T::try_from(rounded).unwrap_or(*sample);
        }
    }
}
