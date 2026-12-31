//! Conservative preflight for sparse, high-contrast lines. Boxes are still
//! sampled on the original working image. Small or ambiguous details retain
//! the normal detector resolution.
use crate::Line;
use image::RgbImage;

pub(super) const PREVIEW_SIDE: f64 = 864.;

#[derive(Debug)]
pub(super) struct Band {
    left: usize,
    top: usize,
    right: usize,
    bottom: usize,
    ink: usize,
    solid: usize,
}

impl Band {
    fn fits(&self, preview_scale: f64, page_h: usize) -> bool {
        let w = self.right + 1 - self.left;
        let h = self.bottom + 1 - self.top;
        h as f64 * preview_scale >= 26.
            && 2 * h < page_h
            && w >= h * 2
            && w <= h * 35
            && self.solid * 4 >= self.ink * 3
            && self.ink * 32 >= w * h
            && self.ink * 2 < w * h
    }

    fn covered(&self, line: &Line, scale: f32) -> bool {
        let [a, b, c, d] = line.points;
        let width = (self.right + 1 - self.left) as f32;
        let height = (self.bottom + 1 - self.top) as f32;
        let (x, y) = (self.left as f32, self.top as f32);
        // Keep uncertainty near the edges below a few antialiased pixels.
        // Require near-horizontal line crops; a slanted or mixed layout
        // needs the original detector.
        let margin = height * 0.06;
        (b[1] - a[1]).abs() * scale < height * 0.12
            && a[0].max(d[0]) * scale <= x + margin
            && b[0].min(c[0]) * scale >= x + width - margin
            && a[1].max(b[1]) * scale <= y + margin
            && d[1].min(c[1]) * scale >= y + height - margin
            && line.crop.height() as f32 <= height * 2.2
    }
}

pub(super) fn consistent(bands: &[Band], lines: &[Line], scale: f64) -> bool {
    !bands.is_empty()
        && bands.len() == lines.len()
        && bands
            .iter()
            .zip(lines)
            .all(|(band, line)| band.covered(line, scale as f32))
}

// A single pass finds horizontal bands and validates a uniform background.
// A weak stroke outside a band, a rule, a photo, a dense page or a small
// footnote vetoes the preview for the entire page.
pub(super) fn inspect(img: &RgbImage) -> Option<Vec<Band>> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    if w.max(h) < 1024 || w.min(h) < 128 {
        return None;
    }
    let preview_scale = PREVIEW_SIDE / w.max(h) as f64;
    let bg = img.get_pixel(0, 0).0;
    let mut flat = 0;
    let mut bands = Vec::<Band>::with_capacity(8);
    let stride = w * 3;
    let max_gap = ((2. / preview_scale).ceil() as usize).max(2);
    for (row, data) in img.as_raw().chunks_exact(stride).enumerate() {
        let (mut left, mut right, mut ink, mut solid) = (w, 0, 0, 0);
        for (x, p) in data.chunks_exact(3).enumerate() {
            let contrast = p[0]
                .abs_diff(bg[0])
                .max(p[1].abs_diff(bg[1]))
                .max(p[2].abs_diff(bg[2]));
            flat += usize::from(contrast < 10);
            if contrast >= 24 {
                left = left.min(x);
                right = x;
                ink += 1;
                solid += usize::from(contrast >= 94);
            }
        }
        if ink == 0 {
            continue;
        }
        if left == 0 || right + 1 == w || row == 0 || row + 1 == h {
            return None;
        }
        if let Some(band) = bands.last_mut()
            && row <= band.bottom + max_gap
        {
            band.left = band.left.min(left);
            band.right = band.right.max(right);
            band.bottom = row;
            band.ink += ink;
            band.solid += solid;
            continue;
        }
        if bands.len() >= 8 {
            return None;
        }
        bands.push(Band {
            left,
            top: row,
            right,
            bottom: row,
            ink,
            solid,
        });
    }
    if flat * 4 < w * h * 3 || bands.is_empty() || !bands.iter().all(|b| b.fits(preview_scale, h)) {
        return None;
    }
    let smallest = bands.iter().map(|b| b.bottom + 1 - b.top).min()?;
    bands
        .iter()
        .all(|b| (b.bottom + 1 - b.top) * 2 <= smallest * 3)
        .then_some(bands)
}

/// Propose rows on crisp, flat pages only. Callers must still validate
/// the recognizers' agreement and use detect() if a proposal is uncertain.
pub fn projected(input: &RgbImage) -> Option<Vec<Line>> {
    if input.width().max(input.height()) > 2000 {
        return None;
    }
    let bands = inspect(input)?;
    let bg = input.get_pixel(0, 0).0;
    let blank = |pixels: &[u8]| {
        pixels
            .chunks_exact(3)
            .all(|p| (0..3).all(|k| p[k].abs_diff(bg[k]) < 8))
    };
    let mut side = 0;
    // Thin, pale annotations can be invisible to the projection threshold.
    // Require a truly flat background in every omitted region.
    for (row, data) in input
        .as_raw()
        .chunks_exact(3 * input.width() as usize)
        .enumerate()
    {
        if side < bands.len() && row > bands[side].bottom {
            side += 1;
        }
        let empty = if side < bands.len() && row >= bands[side].top {
            let b = &bands[side];
            blank(&data[..3 * b.left.saturating_sub(2)])
                && blank(&data[(3 * (b.right + 3)).min(data.len())..])
        } else {
            blank(data)
        };
        if !empty {
            return None;
        }
    }
    let mut previous = 0;
    let mut lines = Vec::with_capacity(bands.len());
    for band in bands {
        let w = band.right + 1 - band.left;
        let h = band.bottom + 1 - band.top;
        if w < h * 5 || !band.horizontal(input) {
            return None;
        }
        let x_pad = (h * 11 + 50) / 100;
        let x = band.left.checked_sub(x_pad)?;
        let y = band.top.checked_sub((h * 16 + 50) / 100)?;
        let end = band.right + x_pad;
        let base = band.bottom + (h * 10 + 50) / 100;
        if end >= input.width() as usize || base >= input.height() as usize || y < previous {
            return None;
        }
        previous = base + 1;
        let crop = image::imageops::crop_imm(
            input,
            x as u32,
            y as u32,
            (end + 1 - x) as u32,
            (base + 1 - y) as u32,
        )
        .to_image();
        let (x, y, end, base) = (x as f32, y as f32, end as f32, base as f32);
        lines.push(Line {
            crop,
            points: [[x, y], [end, y], [end, base], [x, base]],
        });
    }
    Some(lines)
}

impl Band {
    fn horizontal(&self, input: &RgbImage) -> bool {
        let bg = input.get_pixel(0, 0).0;
        let w = self.right + 1 - self.left;
        let h = self.bottom + 1 - self.top;
        let mut tops = [h; 4];
        let mut bottoms = [0; 4];
        let mut last = vec![0; w];
        let mut segments = vec![0; w];
        let mut strong = vec![false; w];
        for y in 0..h {
            let begin = 3 * ((self.top + y) * input.width() as usize + self.left);
            for (x, pixel) in input.as_raw()[begin..begin + 3 * w]
                .chunks_exact(3)
                .enumerate()
            {
                let contrast = pixel[0]
                    .abs_diff(bg[0])
                    .max(pixel[1].abs_diff(bg[1]))
                    .max(pixel[2].abs_diff(bg[2]));
                if contrast >= 24 {
                    if last[x] == 0 || y > last[x] {
                        segments[x] += 1;
                    }
                    last[x] = y + 1;
                    strong[x] |= contrast >= 128;
                    let group = x * 4 / w;
                    tops[group] = tops[group].min(y);
                    bottoms[group] = bottoms[group].max(y);
                }
            }
        }
        // Veto separated columns, barcodes, solid bars and disconnected
        // pale fragments, even when surrounded by very dark text.
        if last.split(|&v| v > 0).any(|gap| gap.len() * 5 > 4 * h)
            || segments.iter().filter(|&&n| n > 1).count() * 25 < w
        {
            return false;
        }
        let mut first = 0;
        while first < w {
            let mut end = first;
            while end < w && last[end] > 0 {
                end += 1;
            }
            if end > first && !strong[first..end].iter().any(|&v| v) {
                return false;
            }
            first = end + 1;
        }
        if (0..4).any(|k| bottoms[k] * 100 < tops[k] * 100 + 55 * h) {
            return false;
        }
        (tops[0] + bottoms[0]).abs_diff(tops[3] + bottoms[3]) * 100 <= 32 * h
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;
    fn page(lines: &[(u32, u32, u8)]) -> RgbImage {
        RgbImage::from_fn(1200, 480, |x, y| {
            for &(row, height, shade) in lines {
                if (row..row + height).contains(&y)
                    && (100..700).contains(&x)
                    && x % 20 < 5
                    && (x % 20 < 2 || !(height / 3..height / 2).contains(&(y - row)))
                {
                    return Rgb([shade; 3]);
                }
            }
            Rgb([255; 3])
        })
    }

    #[test]
    fn only_large_separated_high_contrast_rows_are_eligible() {
        assert_eq!(
            inspect(&page(&[(60, 60, 8), (160, 60, 8)])).unwrap().len(),
            2
        );
        for lines in [
            vec![],
            vec![(20, 60, 180)],
            vec![(60, 18, 8)],
            vec![(60, 84, 8), (180, 42, 8)],
            vec![(60, 60, 8), (220, 11, 8)],
            vec![(60, 60, 8), (220, 60, 200)],
            (0..9).map(|i| (10 + i * 50, 40, 0)).collect(),
        ] {
            assert!(inspect(&page(&lines)).is_none());
        }
    }

    #[test]
    fn projected_rows_keep_all_strokes_and_reject_columns() {
        let mut p = page(&[(60, 60, 8), (160, 60, 8)]);
        let result = projected(&p).unwrap();
        assert_eq!(result.len(), 2);
        for line in &result {
            assert_eq!(
                line.crop.pixels().filter(|v| v[0] == 8).count(),
                30 * (5 * 60 - 3 * 10)
            );
            assert!(line.crop.get_pixel(0, 0)[0] > 250);
        }
        for y in 60..120 {
            for x in 300..500 {
                p.put_pixel(x, y, Rgb([255; 3]));
            }
        }
        assert!(projected(&p).is_none());
    }

    #[test]
    fn no_projection_when_rows_are_slanted_or_when_padding_would_overlap() {
        let angled = RgbImage::from_fn(1200, 480, |x, y| {
            let top = 40 + x / 20;
            let ink = (top..top + 50).contains(&y) && (100..700).contains(&x) && x % 20 < 5;
            Rgb([if ink { 0 } else { 255 }; 3])
        });
        assert!(projected(&angled).is_none());
        assert!(projected(&page(&[(60, 60, 8), (127, 60, 8)])).is_none());
    }

    #[test]
    fn fragments_gradients_and_graphic_bars_bypass_projection() {
        let valid = page(&[(60, 60, 8)]);
        assert!(projected(&valid).is_some());
        let mut pale = valid.clone();
        let mut gradient = valid.clone();
        let mut bars = valid.clone();
        let mut faint_character = valid.clone();
        for y in 0..480 {
            for x in 0..1200 {
                if (225..237).contains(&y) && (370..383).contains(&x) {
                    pale.put_pixel(x, y, Rgb([238; 3]));
                }
                if x > 710 {
                    gradient.put_pixel(x, y, Rgb([255 - ((x - 710) / 40) as u8; 3]));
                }
                if (60..120).contains(&y) && (100..700).contains(&x) && x % 20 < 5 {
                    bars.put_pixel(x, y, Rgb([8; 3]));
                    if x < 120 {
                        faint_character.put_pixel(x, y, Rgb([170; 3]));
                    }
                }
            }
        }
        for image in [pale, gradient, bars, faint_character] {
            assert!(projected(&image).is_none());
        }
        assert!(projected(&page(&[(60, 60, 136)])).is_none());
    }

    #[test]
    fn incomplete_preview_requires_another_pass() {
        let bands = inspect(&page(&[(60, 60, 8)])).unwrap();
        assert!(!consistent(&bands, &[], 1.));
        let mut line = Line {
            crop: RgbImage::new(610, 80),
            points: [[90., 50.], [700., 50.], [700., 130.], [90., 130.]],
        };
        assert!(consistent(&bands, std::slice::from_ref(&line), 1.));
        assert!(consistent(&bands, std::slice::from_ref(&line), 0.99));
        line.points[0][0] = 200.;
        assert!(!consistent(&bands, std::slice::from_ref(&line), 1.));
    }
}
