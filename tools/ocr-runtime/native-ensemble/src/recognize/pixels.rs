use super::{Kind, resample};
use crate::detector::{resize_linear, resize_linear_gray};
use image::{GrayImage, RgbImage};

// Exact line quantiles by counting intensities instead of sorting the pixels.
fn percentile(hist: &[usize; 256], count: usize, percent: usize) -> f64 {
    let pos = (count - 1) * percent;
    let (a, b) = (pos / 100, pos.div_ceil(100));
    let (mut sum, mut lo) = (0, 0);
    for (v, &freq) in hist.iter().enumerate() {
        if sum <= a && a < sum + freq {
            lo = v;
        }
        sum += freq;
        if sum > b {
            return lo as f64 + (v - lo) as f64 * ((pos % 100) as f64 / 100.);
        }
    }
    255.
}

fn frame(data: &mut [u8], hist: &[usize; 256], lo: f64, hi: f64) {
    let table: [u8; 256] =
        std::array::from_fn(|i| ((i as f64 - lo) * 255. / (hi - lo).max(1.)).clamp(0., 255.) as u8);
    let count = data.len();
    let mut adjusted = [0usize; 256];
    for (&v, &freq) in table.iter().zip(hist) {
        adjusted[v as usize] += freq;
    }
    let inverse = percentile(&adjusted, count, 50) < 128.;
    let gamma: [u8; 256] = std::array::from_fn(|i| {
        let v = if inverse { 255 - table[i] } else { table[i] };
        (255. * (f32::from(v) / 255.).powf(1.3)) as u8
    });
    let mut levels = [0usize; 256];
    for (&v, &freq) in gamma.iter().zip(hist) {
        levels[v as usize] += freq;
    }
    let (lo, middle, hi) = (
        percentile(&levels, count, 1),
        percentile(&levels, count, 50),
        percentile(&levels, count, 99),
    );
    let inverse = middle < (lo + hi) / 2.;
    let map: [u8; 256] = std::array::from_fn(|i| {
        let v = gamma[i];
        if hi - lo < 100. && hi - lo > 10. {
            let val = if inverse {
                hi - f64::from(v)
            } else {
                f64::from(v) - lo
            };
            (val * 255. / (hi - lo)).clamp(0., 255.) as u8
        } else if inverse {
            255 - v
        } else {
            v
        }
    });
    for v in data {
        *v = map[*v as usize];
    }
}

pub(super) fn gray(crop: &RgbImage, waraqa: bool) -> GrayImage {
    let mut dst = GrayImage::new(crop.width(), crop.height());
    let mut histogram = [0usize; 256];
    for (pixel, out) in crop.as_raw().chunks_exact(3).zip(dst.as_mut().iter_mut()) {
        let y = (9798 * u32::from(pixel[0])
            + 19235 * u32::from(pixel[1])
            + 3735 * u32::from(pixel[2])
            + 16384)
            >> 15;
        *out = y as u8;
        histogram[y as usize] += 1;
    }
    let count = dst.as_raw().len();
    let lo = percentile(&histogram, count, 2);
    let hi = percentile(&histogram, count, 98);
    if waraqa {
        frame(dst.as_mut(), &histogram, lo, hi);
    } else {
        let median = percentile(&histogram, count, 50);
        if hi - median > 2. * (median - lo) + 8. {
            for y in dst.as_mut() {
                *y = 255 - *y;
            }
        }
    }
    dst
}

pub(super) fn encode(kind: Kind, crop: &RgbImage, width: usize, stride: usize, dst: &mut [f32]) {
    if kind == Kind::Paddle {
        // RGB image storage -> BGR planar model tensors, keeping zero padding.
        let rgb = resize_linear(crop, width as u32, 48);
        let (blue, rest) = dst.split_at_mut(48 * stride);
        let (green, red) = rest.split_at_mut(48 * stride);
        for (row, line) in rgb.as_raw().chunks_exact(3 * width).enumerate() {
            let off = row * stride;
            for (x, pixel) in line.chunks_exact(3).enumerate() {
                red[off + x] = f32::from(pixel[0]) / 127.5 - 1.;
                green[off + x] = f32::from(pixel[1]) / 127.5 - 1.;
                blue[off + x] = f32::from(pixel[2]) / 127.5 - 1.;
            }
        }
        return;
    }
    let g = gray(crop, kind == Kind::Waraqa);
    if kind == Kind::Pg {
        let pixels = resample::cubic(&g, width, 80, false);
        for (val, x) in dst.iter_mut().zip(pixels) {
            *val = f32::from(x) / 127.5 - 1.;
        }
        return;
    }
    let resized = match (kind, g.height()) {
        (Kind::Waraqa, 0..64) => resample::cubic(&g, width, 64, true),
        (Kind::Pleias, 0..=64) => resize_linear_gray(&g, width as u32, 64).into_raw(),
        _ => resample::area(&g, width, 64),
    };
    for (line, row) in dst
        .chunks_exact_mut(stride)
        .zip(resized.chunks_exact(width))
    {
        for (val, &x) in line.iter_mut().zip(row) {
            *val = 1. - f32::from(x) / 255.;
        }
    }
}
