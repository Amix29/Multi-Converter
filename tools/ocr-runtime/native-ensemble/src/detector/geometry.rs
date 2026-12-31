//! Fit a minimum-area rectangle to each convex hull and pad the line
//! before rectification. Keep the text axis within 45 degrees of horizontal.
type Point = [f64; 2];

#[derive(Debug)]
pub(super) struct Region {
    pub center: [f64; 2],
    pub corners: [[f32; 2]; 4],
    pub size: [f64; 2],
}

fn hull_push(points: &mut Vec<Point>, c: Point, start: usize) {
    while points.len() >= start + 2 {
        let a = points[points.len() - 2];
        let b = points[points.len() - 1];
        if (b[0] - a[0]) * (c[1] - a[1]) > (b[1] - a[1]) * (c[0] - a[0]) {
            break;
        }
        points.pop();
    }
    points.push(c);
}

pub(super) fn region(rows: &[Vec<usize>], top: usize) -> Option<Region> {
    // Each scan line contributes only its two extremes to the convex hull.
    let points = rows.iter().enumerate().flat_map(|(j, row)| {
        let y = (top + j) as f64;
        let l = (row[0] / 2) as f64;
        let r = (row[row.len() - 1] / 2) as f64;
        [[l, y], [r, y]]
    });
    let mut hull = vec![];
    for p in points.clone() {
        hull_push(&mut hull, p, 0);
    }
    let start = hull.len() - 1;
    for p in points.rev().skip(1) {
        hull_push(&mut hull, p, start);
    }
    hull.pop();
    if hull.len() < 3 {
        return None;
    }
    let mut best = f64::INFINITY;
    let mut result = None;
    let mut prev = *hull.last()?;
    for &[x, y] in &hull {
        let (mut u, mut v) = (x - prev[0], y - prev[1]);
        prev = [x, y];
        if v.abs() > u.abs() {
            (u, v) = (v, -u);
        }
        if u < 0. {
            (u, v) = (-u, -v);
        }
        let sq = u * u + v * v;
        if sq == 0. {
            continue;
        }
        let (mut x0, mut x1, mut y0, mut y1) = (
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
        );
        for &[a, b] in &hull {
            let (s, t) = (u * a + v * b, u * b - v * a);
            x0 = x0.min(s);
            x1 = x1.max(s);
            y0 = y0.min(t);
            y1 = y1.max(t);
        }
        let area = (x1 - x0) * (y1 - y0) / sq;
        if area >= best {
            continue;
        }
        best = area;
        let center_x = (x0 + x1) * 0.5;
        let center_y = (y0 + y1) * 0.5;
        let center = [
            (u * center_x - v * center_y) / sq,
            (v * center_x + u * center_y) / sq,
        ];
        let (w, h) = (x1 - x0, y1 - y0);
        let pad = 0.75 * w * h / (w + h);
        let corner =
            |s: f64, t: f64| [((u * s - v * t) / sq) as f32, ((v * s + u * t) / sq) as f32];
        let corners = [
            corner(x0 - pad, y0 - pad),
            corner(x1 + pad, y0 - pad),
            corner(x1 + pad, y1 + pad),
            corner(x0 - pad, y1 + pad),
        ];
        result = Some(Region {
            center,
            corners,
            size: [(w + 2. * pad) / sq.sqrt(), (h + 2. * pad) / sq.sqrt()],
        });
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn padded_horizontal_geometry_is_not_transposed() {
        let r = region(&vec![vec![2, 22]; 5], 6).unwrap();
        assert_eq!(r.center, [6., 8.]);
        assert!((r.size[0] - 14.285714).abs() < 0.00001);
        assert!((r.size[1] - 8.285714).abs() < 0.00001);
        assert!(r.corners[0][0] < r.corners[1][0]);
        assert!(r.corners[0][1] < r.corners[3][1]);
    }
    #[test]
    fn rotated_text_gets_an_upright_crop() {
        let rows = (0..12).map(|j| vec![j * 4, j * 4 + 10]).collect::<Vec<_>>();
        let r = region(&rows, 0).unwrap();
        let delta = [
            r.corners[1][0] - r.corners[0][0],
            r.corners[1][1] - r.corners[0][1],
        ];
        assert!((delta[1] / delta[0] - 0.5).abs() < 1e-5);
        assert!(r.size[0] > r.size[1]);
    }
}
