use super::*;
use ::image::{DynamicImage, RgbaImage};
use std::collections::BTreeMap;

pub(super) fn fit(image: &DynamicImage, size: u32) -> RgbaImage {
    let resized = image.resize(size, size, FilterType::Lanczos3).into_rgba8();
    let mut canvas = RgbaImage::new(size, size);
    ::image::imageops::overlay(
        &mut canvas,
        &resized,
        ((size - resized.width()) / 2).into(),
        ((size - resized.height()) / 2).into(),
    );
    canvas
}

// Preserve flat artwork exactly when it already fits a palette. Reserve index
// zero for the black XOR pixels underneath the binary transparency mask.
fn indexed(icon: &RgbaImage) -> (Vec<u8>, Vec<u8>) {
    let mut colors = BTreeMap::new();
    let mut palette = vec![0u8; 1024];
    let mut opaque = Vec::new();
    for pixel in icon.pixels().filter(|p| p[3] >= 128) {
        let [r, g, b, _] = pixel.0;
        opaque.extend_from_slice(&[r, g, b, 255]);
        if colors.len() < 256 {
            let next = colors.len() + 1;
            colors.entry([r, g, b]).or_insert(next);
        }
    }
    let quant = if colors.len() > 255 {
        let q = color_quant::NeuQuant::new(1, 255, &opaque);
        for i in 0..255 {
            let [r, g, b, _] = q.lookup(i).unwrap();
            palette[(i + 1) * 4..][..3].copy_from_slice(&[b, g, r]);
        }
        Some(q)
    } else {
        for (&[r, g, b], &idx) in &colors {
            palette[idx * 4..][..3].copy_from_slice(&[b, g, r]);
        }
        None
    };
    let indices = icon
        .pixels()
        .map(|pixel| {
            let [r, g, b, a] = pixel.0;
            if a < 128 {
                0
            } else if let Some(q) = &quant {
                (q.index_of(&[r, g, b, 255]) + 1) as u8
            } else {
                colors[&[r, g, b]] as u8
            }
        })
        .collect();
    (palette, indices)
}

fn dib(icon: &RgbaImage, depth: u16) -> Vec<u8> {
    let n = icon.width();
    let stride = n.div_ceil(32) * 4;
    let mut mask = vec![0; (stride * n) as usize];
    let mut data = Vec::new();
    data.extend(40u32.to_le_bytes());
    data.extend(n.to_le_bytes());
    data.extend((n * 2).to_le_bytes());
    data.extend(1u16.to_le_bytes());
    data.extend(depth.to_le_bytes());
    data.extend(0u32.to_le_bytes());
    data.extend((n * n * u32::from(depth) / 8).to_le_bytes());
    data.extend([0; 8]);
    data.extend((if depth == 8 { 256u32 } else { 0 }).to_le_bytes());
    data.extend([0; 4]);
    let indices = if depth == 8 {
        let (palette, pixels) = indexed(icon);
        data.extend(palette);
        pixels
    } else {
        Vec::new()
    };
    for y in (0..n).rev() {
        for x in 0..n {
            let [r, g, b, a] = icon.get_pixel(x, y).0;
            if a == 0 || (depth == 8 && a < 128) {
                mask[((n - 1 - y) * stride + x / 8) as usize] |= 0x80 >> (x % 8);
            }
            if depth == 8 {
                data.push(indices[(y * n + x) as usize]);
            } else if a == 0 {
                data.extend([0; 4]);
            } else {
                data.extend([b, g, r, a]);
            }
        }
    }
    data.extend(mask);
    data
}

impl Default for IcoSettings {
    fn default() -> Self {
        Self {
            sizes: vec![256],
            bit_depth: 32,
        }
    }
}

impl IcoSettings {
    pub(crate) fn valid_sizes(&self) -> Result<Vec<u16>> {
        let depth = self.bit_depth;
        let sizes = &self.sizes;
        let invalid = || ConvertError::Message("Tailles ou profondeur ICO invalides.".into());
        if !matches!(depth, 8 | 32)
            || sizes.is_empty()
            || sizes.len() > 6
            || sizes
                .iter()
                .any(|&s| !matches!(s, 16 | 32 | 48 | 64 | 128 | 256) || (s == 256 && depth == 8))
        {
            return Err(invalid());
        }
        let mut sorted = sizes.clone();
        sorted.sort_unstable();
        if sorted.windows(2).any(|p| p[0] == p[1]) {
            return Err(invalid());
        }
        Ok(sorted)
    }
    pub(crate) fn output_bytes(&self) -> Result<u64> {
        let mut bytes = 6;
        for size in self.valid_sizes()? {
            let n = u64::from(size);
            bytes += 16 + 40 + if self.bit_depth == 8 { 1024 } else { 0 };
            bytes += n * n * u64::from(self.bit_depth) / 8 + n.div_ceil(32) * 4 * n;
        }
        Ok(bytes)
    }
}

pub(super) fn encode(path: &Path, image: &DynamicImage, settings: &IcoSettings) -> Result<()> {
    let depth = settings.bit_depth;
    let sorted = settings.valid_sizes()?;
    let max = u32::from(*sorted.last().unwrap());
    // Bound repeated work to the largest requested frame, even for large photos.
    let reduced;
    let image = if sorted.len() > 1 && image.width().max(image.height()) > max {
        reduced = image.resize(max, max, FilterType::Lanczos3);
        &reduced
    } else {
        image
    };
    let mut header = vec![0, 0, 1, 0, sorted.len() as u8, 0];
    let mut frames = Vec::new();
    let start = 6 + 16 * sorted.len();
    for n in sorted {
        let frame = dib(&fit(image, n.into()), depth);
        header.extend([n as u8, n as u8, 0, 0, 1, 0]);
        header.extend(depth.to_le_bytes());
        header.extend((frame.len() as u32).to_le_bytes());
        header.extend(((start + frames.len()) as u32).to_le_bytes());
        frames.extend(frame);
    }
    header.extend(frames);
    std::fs::write(path, header)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quantizes_gradients_and_preserves_binary_transparency() {
        let icon = RgbaImage::from_fn(64, 64, |x, y| {
            ::image::Rgba([
                (x * 4) as u8,
                (y * 4) as u8,
                30,
                if x == 0 { 127 } else { 255 },
            ])
        });
        let (palette, indices) = indexed(&icon);
        assert_eq!(palette.len(), 1024);
        assert_eq!(indices.len(), 4096);
        for row in indices.chunks(64) {
            assert_eq!(row[0], 0);
            assert!(row[1..].iter().all(|index| *index != 0));
        }
    }

    #[test]
    fn multi_frame_icons_preserve_dimensions_and_mask() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.ico");
        let input = DynamicImage::ImageRgba8(RgbaImage::from_pixel(
            64,
            32,
            ::image::Rgba([31, 75, 218, 255]),
        ));
        for depth in [8, 32] {
            let mut sizes = vec![16, 32, 48, 64, 128];
            if depth == 32 {
                sizes.push(256);
            }
            encode(
                &path,
                &input,
                &IcoSettings {
                    sizes: sizes.clone(),
                    bit_depth: depth,
                },
            )
            .unwrap();
            let bytes = std::fs::read(&path).unwrap();
            assert_eq!(bytes[4] as usize, sizes.len());
            assert_eq!(
                bytes.len() as u64,
                IcoSettings {
                    sizes: sizes.clone(),
                    bit_depth: depth
                }
                .output_bytes()
                .unwrap()
            );
            for (i, n) in sizes.iter().enumerate() {
                let entry = &bytes[6 + 16 * i..][..16];
                assert_eq!(entry[0], *n as u8);
                assert_eq!(entry[6], depth as u8);
                let mut one = vec![0, 0, 1, 0, 1, 0];
                one.extend(&entry[..12]);
                one.extend(22u32.to_le_bytes());
                let off = u32::from_le_bytes(entry[12..].try_into().unwrap()) as usize;
                let len = u32::from_le_bytes(entry[8..12].try_into().unwrap()) as usize;
                one.extend(&bytes[off..off + len]);
                let frame = ::image::load_from_memory_with_format(&one, ImageFormat::Ico)
                    .unwrap()
                    .to_rgba8();
                assert_eq!(frame.width(), u32::from(*n));
                assert_eq!(frame.get_pixel(0, 0)[3], 0);
                assert_eq!(
                    frame.get_pixel(frame.width() / 2, frame.height() / 2).0,
                    [31, 75, 218, 255]
                );
            }
        }
        for sizes in [vec![], vec![32, 32], vec![256], vec![99]] {
            assert!(
                encode(
                    &path,
                    &input,
                    &IcoSettings {
                        sizes,
                        bit_depth: 8
                    }
                )
                .is_err()
            );
        }
    }
}
