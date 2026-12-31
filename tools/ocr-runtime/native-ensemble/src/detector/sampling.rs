//! Match the sampling used during calibration without a second image runtime.
use image::{GrayImage, RgbImage};
use rayon::prelude::*;

#[derive(Clone, Copy)]
struct Axis {
    first: usize,
    next: usize,
    weight: i32,
}

fn linear_axis(src: u32, dst: u32, stride: usize) -> Vec<Axis> {
    let ratio = f64::from(src) / f64::from(dst);
    let at = |i: i32| i.clamp(0, src as i32 - 1) as usize * stride;
    (0..dst)
        .map(|i| {
            let pos = ((f64::from(i) + 0.5) * ratio - 0.5) as f32;
            let left = pos.floor();
            Axis {
                first: at(left as i32),
                next: at(left as i32 + 1),
                weight: ((pos - left) * 2048.).round_ties_even() as i32,
            }
        })
        .collect()
}

// The two 11-bit interpolation stages round differently to a single
// bilinear pass. Preserve the intermediate precision at both boundaries.
pub(crate) fn resize_linear(input: &RgbImage, width: u32, height: u32) -> RgbImage {
    let mut out = RgbImage::new(width, height);
    resize::<3>(
        input.as_raw(),
        input.dimensions(),
        out.as_mut(),
        width,
        height,
    );
    out
}

pub(crate) fn resize_linear_gray(input: &GrayImage, width: u32, height: u32) -> GrayImage {
    let mut out = GrayImage::new(width, height);
    resize::<1>(
        input.as_raw(),
        input.dimensions(),
        out.as_mut(),
        width,
        height,
    );
    out
}

fn resize<const N: usize>(src: &[u8], size: (u32, u32), out: &mut [u8], width: u32, height: u32) {
    if out.is_empty() || src.is_empty() {
        return;
    }
    if size == (width, height) {
        out.copy_from_slice(src);
        return;
    }
    let stride = size.0 as usize * N;
    let xs = linear_axis(size.0, width, N);
    let ys = linear_axis(size.1, height, stride);
    let render = |(row, y): (&mut [u8], &Axis)| {
        let top = &src[y.first..][..stride];
        let bottom = &src[y.next..][..stride];
        for (dst, x) in row.chunks_exact_mut(N).zip(&xs) {
            for (c, byte) in dst.iter_mut().enumerate() {
                let mix = |row: &[u8]| {
                    let a = i32::from(row[x.first + c]);
                    let b = i32::from(row[x.next + c]);
                    ((a << 11) + (b - a) * x.weight) >> 4
                };
                let a = (mix(top) * (2048 - y.weight)) >> 16;
                let b = (mix(bottom) * y.weight) >> 16;
                *byte = ((a + b + 2) >> 2) as u8;
            }
        }
    };
    let stride = width as usize * N;
    if out.len() > 900_000 {
        out.par_chunks_exact_mut(stride).zip(&ys).for_each(render);
    } else {
        out.chunks_exact_mut(stride).zip(&ys).for_each(render);
    }
}

struct Area {
    first: usize,
    weights: Vec<f32>,
}

fn coverage(source: u32, dest: u32, factor: f64) -> Vec<Area> {
    (0..dest)
        .map(|i| {
            let lo = f64::from(i) * factor;
            let hi = ((f64::from(i) + 1.) * factor).min(f64::from(source));
            let first = lo.floor() as usize;
            let weights = (first..hi.ceil() as usize)
                .map(|j| {
                    let portion = hi.min(j as f64 + 1.) - lo.max(j as f64);
                    if portion > 1e-3 {
                        (portion / (hi - lo)) as f32
                    } else {
                        0.0
                    }
                })
                .collect();
            Area { first, weights }
        })
        .collect()
}

// Use the same factor on both axes even when the shorter dimension rounds
// to an integer. A one-pixel shift can move an accent out of a line crop.
pub(super) fn downscale(src: &RgbImage, scale: f64) -> RgbImage {
    let size = |s: u32| (f64::from(s) * scale).round_ties_even().max(1.) as u32;
    let (w, h) = (size(src.width()), size(src.height()));
    let xs = coverage(src.width(), w, 1. / scale);
    let ys = coverage(src.height(), h, 1. / scale);
    let mut dst = RgbImage::new(w, h);
    let row_len = 3 * w as usize;
    let stride = 3 * src.width() as usize;
    dst.as_mut()
        .par_chunks_exact_mut(row_len)
        .zip(ys)
        .for_each_init(
            || vec![0f32; row_len],
            |scratch, (out, y)| {
                scratch.fill(0.);
                for (j, weight) in y.weights.iter().enumerate() {
                    let line = &src.as_raw()[(y.first + j) * stride..][..stride];
                    for (pixel, x) in scratch.chunks_exact_mut(3).zip(&xs) {
                        let mut sum = [0f32; 3];
                        for (data, q) in line[3 * x.first..].chunks_exact(3).zip(&x.weights) {
                            for i in 0..3 {
                                sum[i] += f32::from(data[i]) * q;
                            }
                        }
                        for i in 0..3 {
                            pixel[i] += sum[i] * weight;
                        }
                    }
                }
                for (value, s) in out.iter_mut().zip(scratch) {
                    *value = s.round_ties_even() as u8;
                }
            },
        );
    dst
}

// The padded minimum-area rectangle remains a parallelogram after the
// per-axis mapping. A general projective solve would give the same grid.
pub(super) fn sample(src: &RgbImage, corners: &[[f32; 2]; 4], w: u32, h: u32) -> RgbImage {
    let coord = |axis: usize, end: usize, n: u32| {
        (f64::from(corners[end][axis]) - f64::from(corners[0][axis])) / f64::from(n - 1)
    };
    let dx = [coord(0, 1, w), coord(1, 1, w)];
    let dy = [coord(0, 3, h), coord(1, 3, h)];
    let mut out = RgbImage::new(w, h);
    let stride = src.width() as usize * 3;
    let data = src.as_raw();
    let axis = |pos: f64, size: u32, step: usize| {
        // Quantizing these positions to 1/32 introduces visible errors along
        // the edges of small, high contrast glyphs.
        let value = (pos as f32).clamp(0., (size - 1) as f32);
        let index = value as u32;
        (
            index as usize * step,
            (index + 1).min(size - 1) as usize * step,
            value - index as f32,
        )
    };
    for (j, row) in out.as_mut().chunks_exact_mut(w as usize * 3).enumerate() {
        let start = |k: usize| f64::from(corners[0][k]) + j as f64 * dy[k];
        let (x0, y0) = (start(0), start(1));
        for (i, pixel) in row.chunks_exact_mut(3).enumerate() {
            let (left, right, u) = axis(x0 + i as f64 * dx[0], src.width(), 3);
            let (top, bottom, v) = axis(y0 + i as f64 * dx[1], src.height(), stride);
            for (k, c) in pixel.iter_mut().enumerate() {
                let mix = |r: usize| {
                    (1. - u) * f32::from(data[r + left + k]) + u * f32::from(data[r + right + k])
                };
                *c = ((1. - v) * mix(top) + v * mix(bottom) + 0.5) as u8;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    const VALUES: [u8; 12] = [0, 19, 100, 255, 43, 98, 220, 122, 2, 11, 45, 91];

    #[test]
    fn calibration_resizes_preserve_integer_pixel_rounding() {
        let gray = GrayImage::from_raw(4, 3, VALUES.to_vec()).unwrap();
        let rgb = RgbImage::from_fn(4, 3, |x, y| image::Rgb([gray.get_pixel(x, y)[0]; 3]));
        let up = resize_linear_gray(&gray, 7, 4);
        assert_eq!(
            up.as_raw().as_slice(),
            &[
                0, 7, 17, 59, 111, 199, 255, 27, 42, 65, 122, 175, 173, 172, 28, 41, 63, 110, 151,
                126, 110, 2, 5, 10, 28, 48, 75, 91
            ]
        );
        let first_channel = |img: RgbImage| img.pixels().map(|p| p[0]).collect::<Vec<_>>();
        assert_eq!(first_channel(resize_linear(&rgb, 2, 2)), [25, 176, 22, 94]);
        assert_eq!(
            first_channel(downscale(&rgb, 0.76)),
            [17, 82, 197, 31, 95, 115]
        );
    }

    #[test]
    fn subpixel_crop_does_not_quantize_a_stroke_to_whole_pixels() {
        let rgb = RgbImage::from_fn(2, 2, |x, _| image::Rgb([(x * 255) as u8; 3]));
        let crop = sample(
            &rgb,
            &[[0.01, 0.], [0.99, 0.], [0.99, 1.], [0.01, 1.]],
            2,
            2,
        );
        assert_eq!(crop.get_pixel(0, 0)[0], 3);
        assert_eq!(crop.get_pixel(1, 1)[0], 252);
    }
}
