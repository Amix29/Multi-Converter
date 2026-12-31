//! Clockwise border tracing of the thresholded map. Holes get independent
//! contours too. Keep only the crop geometry, never a full mask per line.
use super::geometry::{Region, region};
use anyhow::{Result, ensure};

const OCCUPIED: u8 = 1;
const LEFT: u8 = 2;
const RIGHT: u8 = 4;
// Cap both an individual traced outline and all retained edge buffers.
// The detector grid is at most 2016 × 2016, but a winding contour can
// revisit each occupied pixel several times.
const MAX_OUTLINE: usize = 131_072;
const MAX_TOTAL_OUTLINE: usize = 1_048_576;

pub(super) fn extract(probs: &[f32], w: usize, h: usize) -> Result<Vec<Region>> {
    let pitch = w + 2;
    let mut mask = vec![0u8; pitch * (h + 2)];
    for (row, data) in mask
        .chunks_exact_mut(pitch)
        .skip(1)
        .zip(probs.chunks_exact(w))
    {
        for (byte, score) in row[1..].iter_mut().zip(data) {
            ensure!(score.is_finite(), "Non-finite detector map");
            *byte = u8::from(*score > 0.3);
        }
    }
    let mut regions = vec![];
    let mut remaining = (probs.len() * 8).min(MAX_TOTAL_OUTLINE);
    let mut scan_budget = probs.len() * 16;
    let mut ring = vec![];
    let mut edges: Vec<Vec<usize>> = (0..h).map(|_| vec![]).collect();
    for y in 1..=h {
        for x in 1..=w {
            let at = y * pitch + x;
            if mask[at] == 0 {
                continue;
            }
            for (neighbor, flag, side) in [(at - 1, LEFT, 4), (at + 1, RIGHT, 0)] {
                if mask[neighbor] != 0 || mask[at] & flag != 0 {
                    continue;
                }
                trace(&mut mask, pitch, at, side, &mut ring, &mut remaining)?;
                if ring.len() < 4 {
                    continue;
                }
                let (mut l, mut r, mut t, mut b) = (w, 0, h, 0);
                for &[x, y] in &ring {
                    l = l.min(x);
                    r = r.max(x);
                    t = t.min(y);
                    b = b.max(y);
                }
                if r - l < 2 || b - t < 2 {
                    continue;
                }
                let area = (r - l + 1) * (b - t + 1);
                ensure!(area <= scan_budget, "Detector contour area exceeded");
                scan_budget -= area;
                let rows = &mut edges[t..=b];
                if mean(&ring, probs, w, t, rows) < 0.55 {
                    continue;
                }
                if let Some(rect) = region(rows, t) {
                    ensure!(regions.len() < 2048, "Too many text regions");
                    regions.push(rect);
                }
            }
        }
    }
    Ok(regions)
}

fn trace(
    mask: &mut [u8],
    pitch: usize,
    start: usize,
    side: usize,
    ring: &mut Vec<[usize; 2]>,
    remaining: &mut usize,
) -> Result<()> {
    ring.clear();
    let delta = [
        1,
        pitch + 1,
        pitch,
        pitch - 1,
        usize::MAX,
        0usize.wrapping_sub(pitch + 1),
        0usize.wrapping_sub(pitch),
        0usize.wrapping_sub(pitch - 1),
    ];
    let mut at = start;
    let mut first = None;
    let mut from = side;
    loop {
        let mut next = None;
        for i in from..from + 8 {
            let d = i & 7;
            let to = at.wrapping_add(delta[d]);
            if mask[to] & OCCUPIED != 0 {
                next = Some((to, d));
                break;
            }
            if d == 0 {
                mask[at] |= RIGHT;
            }
            if d == 4 {
                mask[at] |= LEFT;
            }
        }
        let Some((to, d)) = next else {
            return Ok(());
        };
        if at == start && first == Some(to) {
            return Ok(());
        }
        first.get_or_insert(to);
        ensure!(
            *remaining > 0 && ring.len() < MAX_OUTLINE,
            "Detector contour perimeter exceeded"
        );
        *remaining -= 1;
        ring.push([at % pitch - 1, at / pitch - 1]);
        at = to;
        from = (d + 5) & 7;
    }
}

// Pixel centers on the border are included. Vertical crossings toggle
// parity at their upper endpoint. Horizontal edges still contribute their
// own pixels, including the bottom row.
fn mean(
    ring: &[[usize; 2]],
    probs: &[f32],
    width: usize,
    top: usize,
    rows: &mut [Vec<usize>],
) -> f64 {
    for row in rows.iter_mut() {
        row.clear();
    }
    let mut prev = *ring.last().expect("nonempty contour");
    for &[x, y] in ring {
        rows[y - top].push(2 * x);
        if y != prev[1] {
            let [u, v] = if y < prev[1] { [x, y] } else { prev };
            rows[v - top].push(2 * u + 1);
        }
        prev = [x, y];
    }
    let (mut sum, mut count) = (0f64, 0usize);
    for (j, events) in rows.iter_mut().enumerate() {
        events.sort_unstable();
        let data = &probs[(top + j) * width..][..width];
        let mut inside = false;
        let mut cursor = 0;
        for &event in events.iter() {
            let col = event / 2;
            if !inside {
                cursor = cursor.max(col);
            }
            if col >= cursor {
                for &value in &data[cursor..=col] {
                    sum += f64::from(value);
                }
                count += col + 1 - cursor;
                cursor = col + 1;
            }
            inside ^= event % 2 == 1;
        }
    }
    sum / count as f64
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn non_finite_maps_and_pathological_contours_fail_closed() {
        let mut map = vec![0.9; 64];
        map[30] = f32::NAN;
        assert!(extract(&map, 8, 8).is_err());
        // A single, connected zigzag bounded by a small bitmap.
        let (w, h) = (1024, 180);
        let mut winding = vec![0.; w * h];
        for row in 0..h / 2 {
            winding[2 * row * w..(2 * row + 1) * w].fill(1.);
            winding[(2 * row + 1) * w + if row % 2 == 0 { w - 1 } else { 0 }] = 1.;
        }
        assert!(extract(&winding, w, h).is_err());
    }

    #[test]
    fn holes_lower_the_confidence_even_when_the_contour_is_solid() {
        let mut p = vec![0.9; 12 * 12];
        assert_eq!(extract(&p, 12, 12).unwrap().len(), 1);
        for y in 1..11 {
            p[12 * y + 1..12 * y + 11].fill(0.0);
        }
        assert!(extract(&p, 12, 12).unwrap().is_empty());
    }
    #[test]
    fn traces_two_separate_lines_and_rejects_small_noise() {
        let mut p = vec![0.; 17 * 13];
        for y in [0, 1, 2, 8, 9, 10, 11, 12] {
            p[17 * y + 1..17 * y + 15].fill(0.93);
        }
        p[4 * 17] = 0.99;
        assert_eq!(extract(&p, 17, 13).unwrap().len(), 2);
        let edge = vec![0.3; 8 * 8];
        assert!(extract(&edge, 8, 8).unwrap().is_empty());
    }
    #[test]
    fn concavity_does_not_count_as_background_within_the_mask() {
        let mut p = vec![0.; 13 * 13];
        for y in 0..13 {
            p[y * 13..y * 13 + 3].fill(0.85);
        }
        p[10 * 13..].fill(0.85);
        assert_eq!(extract(&p, 13, 13).unwrap().len(), 1);
    }
}
