//! Native CPU detector. Only the detector sees BGR-normalized NCHW data.
//! Returned crops use RGB and coordinates refer to the unscaled input.
mod adaptive;
mod contours;
mod geometry;
mod margins;
mod sampling;

use crate::Line;
pub use adaptive::projected;
use anyhow::{Result, ensure};
use image::RgbImage;
pub use margins::MarginSampler;
use ort::{session::Session, value::Tensor};
use rayon::prelude::*;
pub(crate) use sampling::{resize_linear, resize_linear_gray};
use std::borrow::Cow;
use std::sync::LazyLock;

const SIDE: f64 = 2000.;
const MAX_REGION_PIXELS: u64 = 32_000_000;
const MAX_INPUT_SIDE: u32 = 32_768;
type BgrPlanes<'a> = ((&'a mut [f32], &'a mut [f32]), &'a mut [f32]);

fn tensor(src: &RgbImage) -> Result<Tensor<f32>> {
    let aligned = |v: u32| ((f64::from(v) / 32.).round_ties_even() as u32).max(1) * 32;
    let (w, h) = (aligned(src.width()), aligned(src.height()));
    let scaled = if (w, h) == src.dimensions() {
        Cow::Borrowed(src)
    } else {
        Cow::Owned(resize_linear(src, w, h))
    };
    static CHANNELS: LazyLock<[[f32; 256]; 3]> = LazyLock::new(|| {
        std::array::from_fn(|c| {
            std::array::from_fn(|i| {
                ((i as f64 / 255. - [0.485, 0.456, 0.406][c]) / [0.229, 0.224, 0.225][c]) as f32
            })
        })
    });
    let lut = &*CHANNELS;
    let count = (w * h) as usize;
    let mut data = vec![0f32; 3 * count];
    let (b, gr) = data.split_at_mut(count);
    let (g, r) = gr.split_at_mut(count);
    let normalize = |(((b, g), r), pixels): (BgrPlanes<'_>, &[u8])| {
        for (((blue, green), red), pixel) in b.iter_mut().zip(g).zip(r).zip(pixels.chunks_exact(3))
        {
            *blue = lut[0][usize::from(pixel[2])];
            *green = lut[1][usize::from(pixel[1])];
            *red = lut[2][usize::from(pixel[0])];
        }
    };
    if count > 300_000 {
        b.par_chunks_mut(32_768)
            .zip(g.par_chunks_mut(32_768))
            .zip(r.par_chunks_mut(32_768))
            .zip(scaled.as_raw().par_chunks(98_304))
            .for_each(normalize);
    } else {
        normalize((((b, g), r), scaled.as_raw()));
    }
    Ok(Tensor::from_array((
        [1usize, 3, h as usize, w as usize],
        data,
    ))?)
}

fn lines(
    img: &RgbImage,
    scale: f64,
    map: &[f32],
    width: usize,
    height: usize,
) -> Result<Vec<Line>> {
    let sx = f64::from(img.width()) / width as f64;
    let sy = f64::from(img.height()) / height as f64;
    let mut regions = contours::extract(map, width, height)?;
    // First group overlapping baselines into rows, then sort each row on x.
    // Using a single tolerance-dependent comparator isn't transitive.
    regions.sort_by(|a, b| a.center[1].total_cmp(&b.center[1]));
    let mut start = 0;
    while start < regions.len() {
        let first = &regions[start];
        let mut stop = start + 1;
        while stop < regions.len() {
            let item = &regions[stop];
            if item.center[1] - first.center[1] >= 0.5 * first.size[1].min(item.size[1]) * sy {
                break;
            }
            stop += 1;
        }
        regions[start..stop].sort_by(|a, b| a.center[0].total_cmp(&b.center[0]));
        start = stop;
    }
    let mut remaining = MAX_REGION_PIXELS;
    let mut tasks = Vec::with_capacity(regions.len());
    for r in regions {
        let w = (r.size[0] * sx).round_ties_even() as u32;
        let h = (r.size[1] * sy).round_ties_even() as u32;
        if w < 2 || h < 2 {
            continue;
        }
        let pixels = u64::from(w) * u64::from(h);
        ensure!(pixels <= remaining, "Detector crop budget exceeded");
        remaining -= pixels;
        let positions = r
            .corners
            .map(|[x, y]| [(f64::from(x) * sx) as f32, (f64::from(y) * sy) as f32]);
        tasks.push((positions, w, h));
    }
    let rectify = |(positions, w, h): ([[f32; 2]; 4], u32, u32)| {
        let points = positions.map(|p| p.map(|v| (f64::from(v) / scale) as f32));
        Line {
            crop: sampling::sample(img, &positions, w, h),
            points,
        }
    };
    Ok(
        if tasks.len() > 2 && MAX_REGION_PIXELS - remaining > 100_000 {
            tasks.into_par_iter().map(rectify).collect()
        } else {
            tasks.into_iter().map(rectify).collect()
        },
    )
}

pub fn detect(input: &RgbImage, model: &mut Session) -> Result<Vec<Line>> {
    detect_with_policy(input, model, false).map(|(lines, _)| lines)
}

/// The flag indicates whether regions came from a reduced-resolution proposal.
pub fn detect_adaptive(input: &RgbImage, model: &mut Session) -> Result<(Vec<Line>, bool)> {
    detect_with_policy(input, model, true)
}

fn detect_with_policy(
    input: &RgbImage,
    model: &mut Session,
    adaptive: bool,
) -> Result<(Vec<Line>, bool)> {
    let (img, scale) = working_page(input)?;
    if adaptive && let Some(bands) = adaptive::inspect(&img) {
        let ratio = adaptive::PREVIEW_SIDE / f64::from(img.width().max(img.height()));
        let preview = sampling::downscale(&img, ratio);
        let candidate = run(&img, &preview, scale, model)?;
        if adaptive::consistent(&bands, &candidate, scale) {
            return Ok((candidate, true));
        }
    }
    Ok((run(&img, &img, scale, model)?, false))
}

fn working_page(input: &RgbImage) -> Result<(Cow<'_, RgbImage>, f64)> {
    let (w, h) = input.dimensions();
    ensure!(
        w.min(h) > 0 && w.max(h) <= MAX_INPUT_SIDE && u64::from(w) * u64::from(h) <= 120_000_000,
        "Input dimensions exceed detector budget"
    );
    let scale = (SIDE / f64::from(w.max(h))).min(1.);
    let img = if scale < 1. {
        Cow::Owned(sampling::downscale(input, scale))
    } else {
        Cow::Borrowed(input)
    };
    Ok((img, scale))
}

fn run(
    source: &RgbImage,
    detector_input: &RgbImage,
    scale: f64,
    model: &mut Session,
) -> Result<Vec<Line>> {
    let outputs = model.run(ort::inputs![tensor(detector_input)?])?;
    ensure!(outputs.len() == 1, "Invalid number of detector maps");
    let (shape, probs) = outputs[0].try_extract_tensor::<f32>()?;
    let [1, 1, rows, cols] = **shape else {
        anyhow::bail!("Invalid detector output dimensions")
    };
    ensure!(
        (1..=2016).contains(&cols)
            && (1..=2016).contains(&rows)
            && rows * cols == probs.len() as i64,
        "Invalid detector map size"
    );
    lines(source, scale, probs, cols as usize, rows as usize)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn detector_keeps_the_original_page_coordinate_space() {
        let mut map = vec![0.; 80 * 60];
        for i in 12..=21 {
            map[80 * i + 16..80 * i + 41].fill(0.9);
        }
        let page = RgbImage::from_pixel(160, 120, image::Rgb([7, 13, 44]));
        let result = lines(&page, 0.5, &map, 80, 60).unwrap();
        assert_eq!(result.len(), 1);
        let line = &result[0];
        let center = (line.points[0][0] + line.points[2][0]) / 2.;
        assert!((center - 112.).abs() < 1e-4);
        assert!(line.crop.pixels().all(|p| p.0 == [7, 13, 44]));
    }
    #[test]
    fn replicated_edges_keep_the_pixel_channels_in_order() {
        let img = RgbImage::from_fn(3, 3, |x, y| image::Rgb([x as u8, y as u8, 17]));
        let crop = sampling::sample(&img, &[[-1., -1.], [3., -1.], [3., 3.], [-1., 3.]], 5, 5);
        assert_eq!(crop.get_pixel(0, 0).0, [0, 0, 17]);
        assert_eq!(crop.get_pixel(2, 2).0, [1, 1, 17]);
        assert_eq!(crop.get_pixel(4, 4).0, [2, 2, 17]);
    }
}
