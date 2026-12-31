//! Retry a difficult line with a little more or less context on both sides
//! of the baseline. Retain the orientation, width and original sample pitch.
use super::{MAX_REGION_PIXELS, sampling, working_page};
use crate::Line;
use anyhow::{Result, ensure};
use image::RgbImage;
use std::borrow::Cow;

pub struct MarginSampler<'a> {
    img: Cow<'a, RgbImage>,
    scale: f64,
}

impl<'a> MarginSampler<'a> {
    pub fn new(input: &'a RgbImage) -> Result<Self> {
        let (img, scale) = working_page(input)?;
        Ok(Self { img, scale })
    }
    pub fn crop(&self, line: &Line, offset: f64) -> Result<RgbImage> {
        let (w, h) = line.crop.dimensions();
        ensure!((-0.25..=0.5).contains(&offset), "Invalid margin");
        ensure!(
            w >= 2 && h >= 2 && w <= 8192 && h <= 8192,
            "Invalid crop dimensions"
        );
        ensure!(
            line.points
                .iter()
                .flatten()
                .all(|v| v.is_finite() && v.abs() < 131072.),
            "Invalid crop coordinates"
        );
        let delta = (offset * f64::from(h)).round_ties_even() as i32;
        let height = (h as i32 + delta * 2) as u32;
        ensure!(
            height >= 2 && u64::from(w) * u64::from(height) <= MAX_REGION_PIXELS,
            "Margin crop too large"
        );
        if delta == 0 {
            return Ok(line.crop.clone());
        }
        let mut points = line
            .points
            .map(|p| p.map(|v| (f64::from(v) * self.scale) as f32));
        let (top, bottom) = points.split_at_mut(2);
        for (a, b) in top.iter_mut().zip(bottom.iter_mut().rev()) {
            for (u, v) in a.iter_mut().zip(b) {
                let vector = (*v - *u) / (h - 1) as f32;
                *u -= delta as f32 * vector;
                *v += delta as f32 * vector;
            }
        }
        Ok(sampling::sample(&self.img, &points, w, height))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn context_changes_height_and_keeps_strokes_in_place() {
        let src = RgbImage::from_fn(160, 160, |x, y| image::Rgb([x as u8, y as u8, 0]));
        let cropper = MarginSampler::new(&src).unwrap();
        let line = Line {
            crop: image::imageops::crop_imm(&src, 20, 30, 80, 100).to_image(),
            points: [[20., 30.], [99., 30.], [99., 129.], [20., 129.]],
        };
        for (factor, delta) in [(0.12, 12), (0.26, 26), (-0.04, -4), (0., 0)] {
            let out = cropper.crop(&line, factor).unwrap();
            assert_eq!(out.dimensions(), (80, (100 + 2 * delta) as u32));
            assert_eq!(out.get_pixel(0, 0).0, [20, (30 - delta) as u8, 0]);
            assert_eq!(
                out.get_pixel(66, (50 + delta) as u32),
                line.crop.get_pixel(66, 50)
            );
        }
        assert!(cropper.crop(&line, f64::NAN).is_err());
    }
    #[test]
    fn slanted_margin_follows_the_line_normal_and_replicates_near_edges() {
        let src = RgbImage::from_fn(160, 160, |x, y| image::Rgb([x as u8, y as u8, 0]));
        let cropper = MarginSampler::new(&src).unwrap();
        let line = Line {
            crop: RgbImage::new(101, 51),
            points: [[10., 1.], [110., 21.], [100., 71.], [0., 51.]],
        };
        let out = cropper.crop(&line, 0.2).unwrap();
        assert_eq!(out.get_pixel(0, 0).0, [12, 0, 0]);
        assert_eq!(out.get_pixel(100, 70).0, [98, 81, 0]);
    }
}
