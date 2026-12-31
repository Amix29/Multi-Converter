use image::{GrayImage, Luma, RgbImage, imageops};
use std::collections::VecDeque;

fn median(bytes: &[u8]) -> u8 {
    let mut histogram = [0usize; 256];
    for &v in bytes {
        histogram[v as usize] += 1;
    }
    let mut count = 0;
    for (i, n) in histogram.into_iter().enumerate() {
        count += n;
        if count > bytes.len() / 2 {
            return i as u8;
        }
    }
    0
}

fn gray(crop: &RgbImage) -> GrayImage {
    let mut img = GrayImage::new(crop.width(), crop.height());
    for (dst, pixel) in img.as_mut().iter_mut().zip(crop.as_raw().chunks_exact(3)) {
        *dst = ((19595 * u32::from(pixel[0])
            + 38470 * u32::from(pixel[1])
            + 7471 * u32::from(pixel[2])
            + 32768)
            >> 16) as u8;
    }
    let top = (img.height() / 10).max(1) * img.width();
    if median(&img.as_raw()[..top as usize]) < 128 {
        imageops::invert(&mut img);
    }
    img
}

fn normalize(mut img: GrayImage) -> GrayImage {
    let mut hist = [0usize; 256];
    for &v in img.as_raw() {
        hist[v as usize] += 1;
    }
    let lo = hist.iter().position(|&n| n > 0).unwrap_or_default();
    let mut removed = img.as_raw().len() / 100;
    let mut hi = 255;
    while hi > lo && hist[hi] <= removed {
        removed -= hist[hi];
        hi -= 1;
    }
    if hi > lo {
        let scale = 255. / (hi - lo) as f64;
        let offset = -(lo as f64) * scale;
        let table: [u8; 256] = std::array::from_fn(|i| (i as f64 * scale + offset) as u8);
        for v in img.as_mut() {
            *v = table[*v as usize];
        }
    }
    img
}

// Two sliding maxima provide a local white level, even on a shaded scan.
fn relight(src: &GrayImage) -> GrayImage {
    let (w, h) = (src.width() as usize, src.height() as usize);
    let radius = (h / 10).max(2);
    let mut dst = vec![0u8; w * h];
    let mut buf = vec![0u8; w * h];
    let mut q = VecDeque::with_capacity(radius * 2 + 1);
    let mut max_filter = |a: &[u8], b: &mut [u8], n: usize, m: usize| {
        for (row, data) in a.chunks_exact(n).enumerate() {
            q.clear();
            let mut j = 0;
            for x in 0..n {
                while q.front().is_some_and(|&i| i + radius < x) {
                    q.pop_front();
                }
                while j < n.min(x + radius + 1) {
                    while q.back().is_some_and(|&i| data[i] <= data[j]) {
                        q.pop_back();
                    }
                    q.push_back(j);
                    j += 1;
                }
                b[x * m + row] = data[q[0]];
            }
        }
    };
    max_filter(src.as_raw(), &mut buf, w, h);
    max_filter(&buf, &mut dst, h, w);
    for (v, &input) in dst.iter_mut().zip(src.as_raw()) {
        *v = 255 - v.saturating_sub(input);
    }
    GrayImage::from_raw(w as u32, h as u32, dst).expect("same number of pixels")
}

fn framed(src: &GrayImage) -> GrayImage {
    let mut img = GrayImage::from_pixel(src.width() + 24, src.height() + 24, Luma([255]));
    imageops::replace(&mut img, src, 12, 12);
    img
}

fn lanczos(n: usize, m: usize) -> Vec<(usize, Vec<i32>)> {
    let scale = n as f64 / m as f64;
    let radius = scale.max(1.);
    let sinc = |x: f64| if x == 0. { 1. } else { x.sin() / x };
    (0..m)
        .map(|pos| {
            let center = (pos as f64 + 0.5) * scale - 0.5;
            let first = (center - 3. * radius).ceil().max(0.) as usize;
            let last = ((center + 3. * radius).floor() as usize).min(n - 1);
            let weights = (first..=last)
                .map(|i| {
                    let x = (i as f64 - center) * std::f64::consts::PI / radius;
                    sinc(x) * sinc(x / 3.)
                })
                .collect::<Vec<_>>();
            let norm = 4_194_304. / weights.iter().sum::<f64>();
            (
                first,
                weights.iter().map(|&v| (v * norm).round() as i32).collect(),
            )
        })
        .collect()
}

fn rescale(src: &GrayImage, h: usize) -> GrayImage {
    let (a, b) = (src.width() as usize, src.height() as usize);
    let w = ((a * h) as f64 / b as f64)
        .round_ties_even()
        .clamp(1., 4096.) as usize;
    let mut result = GrayImage::new(w as u32, h as u32);
    let mut intermediate = vec![0u8; w * b];
    let horizontal = lanczos(a, w);
    let rounded = |v: i32| ((v + (1 << 21)) >> 22).clamp(0, 255) as u8;
    for (row, dst) in src
        .as_raw()
        .chunks_exact(a)
        .zip(intermediate.chunks_exact_mut(w))
    {
        for ((start, taps), x) in horizontal.iter().zip(dst) {
            *x = rounded(
                taps.iter()
                    .zip(&row[*start..])
                    .map(|(&c, &p)| c * i32::from(p))
                    .sum(),
            );
        }
    }
    for ((start, taps), dst) in lanczos(b, h)
        .iter()
        .zip(result.as_mut().chunks_exact_mut(w))
    {
        let rows = &intermediate[*start * w..];
        for (i, x) in dst.iter_mut().enumerate() {
            *x = rounded(
                taps.iter()
                    .zip(rows[i..].iter().step_by(w))
                    .map(|(&c, &p)| c * i32::from(p))
                    .sum(),
            );
        }
    }
    result
}

fn trim(src: &GrayImage) -> GrayImage {
    let (mut l, mut t) = src.dimensions();
    let (mut r, mut b) = (0, 0);
    for (x, y, p) in src.enumerate_pixels() {
        if p.0[0] < 128 {
            l = l.min(x);
            t = t.min(y);
            r = r.max(x + 1);
            b = b.max(y + 1);
        }
    }
    if r <= l || b <= t {
        return src.clone();
    }
    let crop = imageops::crop_imm(src, l, t, r - l, b - t).to_image();
    rescale(&crop, 40)
}

pub(super) struct Variants {
    pub raw: GrayImage,
    pub scaled: GrayImage,
    pub trimmed: GrayImage,
    pub local: GrayImage,
    pub binary: GrayImage,
    pub uneven: bool,
}

impl Variants {
    pub fn new(crop: &RgbImage) -> Self {
        let gray = gray(crop);
        let uneven = if crop.width() >= 8 && crop.width() >= crop.height() * 2 {
            let w = crop.width() as usize;
            let mut part = Vec::new();
            let mut min = 255u8;
            let mut max = 0;
            for i in 0..8 {
                part.clear();
                for row in gray.as_raw().chunks_exact(w) {
                    part.extend_from_slice(&row[i * w / 8..(i + 1) * w / 8]);
                }
                let v = median(&part);
                min = min.min(v);
                max = max.max(v);
            }
            max - min > 40
        } else {
            false
        };
        let local = framed(&rescale(&normalize(relight(&gray)), 60));
        let raw = normalize(gray);
        let scaled = framed(&rescale(&raw, 72));
        let trimmed = framed(&trim(&raw));
        let raw = framed(&raw);
        let mut binary = local.clone();
        for v in binary.as_mut() {
            *v = if *v > 150 { 255 } else { 0 };
        }
        Self {
            raw,
            scaled,
            trimmed,
            local,
            binary,
            uneven,
        }
    }
}
