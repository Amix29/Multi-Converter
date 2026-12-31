//! Retry a quarter turn only after an effectively empty, low-confidence read.
//! Restore boxes to the user's coordinate plane before returning the result.
use crate::{
    layout::{Block, Bounds},
    pipeline::Output,
};
use anyhow::Result;
use image::{RgbImage, imageops};

fn weak(blocks: &[Block]) -> bool {
    blocks.len() <= 2
        && blocks.iter().all(|b| b.confidence < 0.90)
        && blocks
            .iter()
            .map(|b| b.text.trim().chars().count())
            .sum::<usize>()
            <= 4
}

fn score(blocks: &[Block]) -> f32 {
    let mut count = 0;
    let mut sum = 0.;
    for block in blocks {
        if block.confidence >= 0.8
            && block
                .text
                .chars()
                .filter(|c| c.is_alphabetic())
                .take(4)
                .count()
                == 4
        {
            count += 1;
            sum += block.text.chars().count() as f32 * block.confidence;
        }
    }
    if count >= 4 { sum } else { 0. }
}
fn restore(b: Bounds, w: f32, h: f32, ccw: bool) -> Option<Bounds> {
    let (l, t) = if ccw {
        (w - b.y - b.height, b.x)
    } else {
        (b.y, h - b.x - b.width)
    };
    let x = l.max(0.);
    let y = t.max(0.);
    let width = (l + b.height).min(w) - x;
    let height = (t + b.width).min(h) - y;
    (width > 0. && height > 0.).then_some(Bounds {
        x,
        y,
        width,
        height,
    })
}

pub(super) fn read(
    input: &RgbImage,
    mut run: impl FnMut(&RgbImage) -> Result<Output>,
) -> Result<Output> {
    let mut best = run(input)?;
    let (w, h) = input.dimensions();
    if w.min(h) < 500 || !weak(&best.blocks) {
        return Ok(best);
    }
    // Reject blank scans before allocating a rotated copy.
    let stride = (input.len() / 3 / 130_000).max(1);
    let mut samples = 0;
    let mut ink = 0;
    for rgb in input.as_raw().chunks_exact(3).step_by(stride) {
        samples += 1;
        if rgb.iter().map(|&x| u16::from(x)).sum::<u16>() < 3 * 187 {
            ink += 1;
        }
    }
    if ink * 1000 < samples * 3 {
        return Ok(best);
    }
    let mut top = 40.;
    for ccw in [true, false] {
        let rotated = if ccw {
            imageops::rotate270(input)
        } else {
            imageops::rotate90(input)
        };
        let mut candidate = run(&rotated)?;
        drop(rotated);
        let s = score(&candidate.blocks);
        let (w, h) = (w as f32, h as f32);
        let mut valid = s >= top;
        if valid {
            for b in &mut candidate.blocks {
                let Some(bounds) = restore(b.bbox, w, h, ccw) else {
                    valid = false;
                    break;
                };
                b.bbox = bounds;
            }
        }
        // Include unsuccessful attempts in diagnostic timings.
        let (winner, other) = if valid {
            top = s;
            (&mut candidate.stats, &best.stats)
        } else {
            (&mut best.stats, &candidate.stats)
        };
        winner.attempts += other.attempts;
        winner.detection_us += other.detection_us;
        winner.recognition_us += other.recognition_us;
        winner.fuse_us += other.fuse_us;
        for (&key, &time) in &other.by_model_us {
            *winner.by_model_us.entry(key).or_default() += time;
        }
        if valid {
            best = candidate;
        }
    }
    Ok(best)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn block() -> Block {
        Block {
            text: "A full line of text".into(),
            confidence: 0.91,
            bbox: Bounds {
                x: 20.,
                y: 100.,
                width: 70.,
                height: 12.,
            },
        }
    }
    #[test]
    fn invert_both_rotations() {
        let a = restore(block().bbox, 500., 650., true).unwrap();
        assert_eq!((a.x, a.y, a.width, a.height), (388., 20., 12., 70.));
        let b = restore(block().bbox, 500., 650., false).unwrap();
        assert_eq!((b.x, b.y, b.width, b.height), (100., 560., 12., 70.));
    }
    #[test]
    fn reject_spurious_fragments() {
        assert_eq!(score(&vec![block(); 3]), 0.);
        assert!(score(&vec![block(); 4]) > 40.);
        assert!(weak(&[]));
        assert!(!weak(&[block()]));
    }
    #[test]
    fn blank_is_read_once() {
        let mut n = 0;
        read(
            &RgbImage::from_pixel(600, 600, image::Rgb([255; 3])),
            |_| {
                n += 1;
                Ok(Output {
                    stats: Default::default(),
                    blocks: vec![],
                    lines: vec![],
                    rows: vec![],
                })
            },
        )
        .unwrap();
        assert_eq!(n, 1);
    }
}
