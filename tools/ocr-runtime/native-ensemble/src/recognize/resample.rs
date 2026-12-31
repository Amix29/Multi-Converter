//! Grayscale line resampling for the recognizers and script router.
//! All kernels are separable. The two cubic profiles differ both in edge
//! handling and in the stage at which intermediate samples are rounded.
use image::GrayImage;

struct Weights<T> {
    first: usize,
    weights: Vec<T>,
}

fn taps(n: usize, m: usize, warp: bool) -> Vec<Weights<i32>> {
    let scale = n as f64 / m as f64;
    let support = if warp { 1. } else { scale.max(1.) };
    let a = if warp { -0.75 } else { -0.5 };
    let weight = |x: f64| {
        let d = x.abs();
        if d < 1. {
            ((a + 2.) * d - (a + 3.)) * d * d + 1.
        } else if d < 2. {
            a * (((d - 5.) * d + 8.) * d - 4.)
        } else {
            0.
        }
    };
    (0..m)
        .map(|dest| {
            let center = (dest as f64 + 0.5) * scale - 0.5;
            let radius = 2. * support;
            let lo = (center - radius).ceil() as isize;
            let hi = (center + radius).floor() as isize;
            let first = lo.max(0) as usize;
            let last = (hi as usize).min(n - 1);
            let mut coeff = vec![0.; last - first + 1];
            for i in lo..=hi {
                if !warp && (i < 0 || i >= n as isize) {
                    continue;
                }
                let edge = i.clamp(0, n as isize - 1) as usize;
                coeff[edge - first] += weight((i as f64 - center) / support);
            }
            let norm = if warp {
                2048.
            } else {
                4_194_304. / coeff.iter().sum::<f64>()
            };
            let weights = coeff.iter().map(|&v| (norm * v).round() as i32).collect();
            Weights { first, weights }
        })
        .collect()
}

fn rounded(value: i32, shift: usize) -> u8 {
    ((value + (1 << (shift - 1))) >> shift).clamp(0, 255) as u8
}

pub(super) fn cubic(src: &GrayImage, w: usize, h: usize, warp: bool) -> Vec<u8> {
    let (a, b) = (src.width() as usize, src.height() as usize);
    let horiz = taps(a, w, warp);
    let vert = taps(b, h, warp);
    let mut intermediate = vec![0i32; w * b];
    for (row, dst) in src
        .as_raw()
        .chunks_exact(a)
        .zip(intermediate.chunks_exact_mut(w))
    {
        for (c, x) in horiz.iter().zip(dst) {
            let mut sum = 0;
            for (&q, &pix) in c.weights.iter().zip(&row[c.first..]) {
                sum += q * i32::from(pix);
            }
            *x = if warp {
                sum
            } else {
                i32::from(rounded(sum, 22))
            };
        }
    }
    let mut output = vec![0; h * w];
    for (c, dst) in vert.iter().zip(output.chunks_exact_mut(w)) {
        let rows = &intermediate[c.first * w..];
        for (i, pix) in dst.iter_mut().enumerate() {
            let mut sum = 0;
            for (&q, &v) in c.weights.iter().zip(rows[i..].iter().step_by(w)) {
                sum += q * v;
            }
            *pix = rounded(sum, 22);
        }
    }
    output
}

// Integrate each source pixel's fractional area in a destination bin.
// Construct the overlaps in integer coordinates to avoid slivers at boundaries.
fn interval(n: usize, m: usize) -> Vec<Weights<f32>> {
    (0..m)
        .map(|i| {
            let lo = i * n;
            let hi = lo + n;
            let first = lo / m;
            let weights = (first..hi.div_ceil(m))
                .map(|j| {
                    let overlap = hi.min((j + 1) * m) - lo.max(j * m);
                    overlap as f32 / n as f32
                })
                .collect();
            Weights { first, weights }
        })
        .collect()
}

pub(super) fn area(src: &GrayImage, w: usize, h: usize) -> Vec<u8> {
    let (a, b) = (src.width() as usize, src.height() as usize);
    if a == w && b == h {
        return src.as_raw().clone();
    }
    let horiz = interval(a, w);
    let vert = interval(b, h);
    let mut cols = vec![0f32; w];
    let mut output = vec![0u8; w * h];
    for (v, dst) in vert.iter().zip(output.chunks_exact_mut(w)) {
        cols.fill(0.);
        for (j, &wy) in v.weights.iter().enumerate() {
            let row = &src.as_raw()[(v.first + j) * a..];
            for (c, sum) in horiz.iter().zip(cols.iter_mut()) {
                let mut x = 0.;
                for (&wx, &value) in c.weights.iter().zip(&row[c.first..]) {
                    x += wx * f32::from(value);
                }
                *sum += x * wy;
            }
        }
        for (&value, pix) in cols.iter().zip(dst) {
            *pix = if a == w * 2 && b == h * 2 {
                (value + 0.5) as u8
            } else {
                value.round_ties_even() as u8
            };
        }
    }
    output
}
