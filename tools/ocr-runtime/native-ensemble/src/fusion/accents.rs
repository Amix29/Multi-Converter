//! Distinctive detached or fused tone signs over circumflex vowels.
use super::{optical::Glyph, shapes::components};

struct Mask<'a> {
    width: usize,
    ink: &'a [u8],
    threshold: u8,
}
impl Mask<'_> {
    fn on(&self, x: i32, y: i32) -> bool {
        self.ink[y as usize * self.width + x as usize] >= self.threshold
    }
    fn strokes(&self, r: Glyph, y: i32) -> usize {
        (r.x..r.end)
            .filter(|&x| self.on(x, y) && (x == r.x || !self.on(x - 1, y)))
            .count()
    }
    fn boxes(&self) -> Vec<Glyph> {
        let mut b: Vec<_> = components(self.ink, self.width, self.threshold)
            .into_iter()
            .filter(|s| s.area >= 3)
            .map(|s| s.rect)
            .collect();
        b.sort_unstable_by_key(|r| r.x);
        b
    }
    fn height(&self) -> f32 {
        (self.ink.len() / self.width) as f32
    }

    fn upper(&self, c: char, mark: Glyph) -> Option<char> {
        if mark.height() < 12 {
            return None;
        }
        let mut sizes = Vec::new();
        let mid = mark.height() / 2;
        let (mut n, mut x, mut y, mut xy, mut xx, mut yy) = (0f64, 0., 0., 0., 0., 0.);
        for j in 0..=mid + 1 {
            let mut size = 0;
            for i in 0..mark.width() {
                if !self.on(mark.x + i, mark.y + j) {
                    continue;
                }
                size += 1;
                if j < mid {
                    n += 1.;
                    x += i as f64;
                    y += j as f64;
                    xy += (i * j) as f64;
                    xx += (i * i) as f64;
                    yy += (j * j) as f64;
                }
            }
            sizes.push(size)
        }
        let mid = mid as usize;
        let widest = *sizes[1..mid].iter().max()? as f64;
        if widest < 1.2 * *sizes[mid - 1..].iter().min()? as f64 {
            return None;
        }
        let (var_x, var_y) = (xx * n - x * x, yy * n - y * y);
        if n < 1. || var_x < n * n || var_y < n * n {
            return None;
        }
        let slope = (xy * n - x * y) / (var_x * var_y).sqrt();
        let center = x / (n * mark.width() as f64);
        match c {
            'Ồ' if slope < -0.47 && center > 0.54 => Some('Ố'),
            'Ỏ' if slope.abs() < 0.3
                && (0.42..0.58).contains(&center)
                && widest > 0.4 * mark.width() as f64 =>
            {
                Some('Ổ')
            }
            _ => None,
        }
    }

    fn vowel(&self, c: char, b: Glyph, boxes: &[Glyph]) -> Option<char> {
        let w = b.width() as f32;
        let h = b.height() as f32;
        let signs: Vec<_> = boxes
            .iter()
            .copied()
            .filter(|r| {
                (r.center() - b.center()).abs() < 0.36 * w
                    && (r.bottom - b.y) as f32 <= 0.04 * h
                    && (r.height() as f32) < 0.56 * h
            })
            .collect();
        let cap = *signs.iter().max_by_key(|r| r.bottom)?;
        if (cap.width() as f32) < 0.35 * w
            || (b.y - cap.bottom) as f32 > 0.24 * h
            || cap.height() < 4
            || !(cap.bottom - 3..cap.bottom).any(|y| self.strokes(cap, y) == 2)
        {
            return None;
        }
        if c.is_uppercase() && signs.len() == 1 {
            return self.upper(c, cap);
        }
        let high: Vec<_> = signs.into_iter().filter(|r| r.bottom < cap.y).collect();
        match (c, high.as_slice()) {
            ('ê', [a])
                if a.width() as f32 > 2.1 * a.height() as f32
                    && a.width() as f32 > 0.60 * w
                    && a.height() >= 3
                    && (a.y..a.bottom).any(|y| self.strokes(*a, y) == 2) =>
            {
                Some('ễ')
            }
            ('ế', [a, d])
                if (a.height() as f32) < 0.55 * d.height() as f32
                    && (a.y - d.y).abs() <= 1
                    && (0.0..=0.22 * w).contains(&((d.x - a.end) as f32))
                    && ((d.end - a.x) as f32) < 0.63 * w =>
            {
                Some('ể')
            }
            _ => None,
        }
    }
    fn propose(&self, text: &str, g: &[Glyph]) -> Option<String> {
        let count = text.split_whitespace().count();
        if count == 0 || count > g.len() {
            return None;
        }
        let mut gaps: Vec<_> = g
            .windows(2)
            .enumerate()
            .map(|(i, p)| (p[1].x - p[0].end + 1, i + 1))
            .collect();
        gaps.sort_unstable_by_key(|p| std::cmp::Reverse(p.0));
        gaps.truncate(count - 1);
        if gaps.iter().any(|&(n, _)| (n as f32) < 0.15 * self.height()) {
            return None;
        }
        gaps.sort_unstable_by_key(|p| p.1);
        gaps.push((0, g.len()));
        let mut words = text.split_whitespace().zip(gaps);
        let mut start = 0;
        let boxes = self.boxes();
        let mut out = String::new();
        for token in text.split_inclusive(char::is_whitespace) {
            if token.trim().is_empty() {
                out.push_str(token);
                continue;
            }
            let (word, (_, end)) = words.next()?;
            let x0 = g[start].x as f32;
            let unit = (g[end - 1].end as f32 - x0) / word.chars().count() as f32;
            start = end;
            for (i, c) in token.chars().enumerate() {
                if !"ỒỎếê".contains(c) {
                    out.push(c);
                    continue;
                }
                let x = x0 + (i as f32 + 0.5) * unit;
                let mut bases = boxes.iter().filter(|r| {
                    (r.center() - x).abs() < 0.40 * unit
                        && r.height() as f32 > 0.30 * self.height()
                        && (0.56..1.4).contains(&(r.width() as f32 / r.height() as f32))
                });
                if let Some(&b) = bases.next()
                    && bases.next().is_none()
                    && let Some(fixed) = self.vowel(c, b, &boxes)
                {
                    out.push(fixed)
                } else {
                    out.push(c)
                }
            }
        }
        Some(out)
    }
}

pub(super) fn revise(text: &mut String, pixels: &[u8], width: usize, g: &[Glyph]) {
    if !text.contains(['Ồ', 'Ỏ', 'ế', 'ê']) || pixels.len() > 500_000 {
        return;
    }
    let mut candidate = None;
    let mut votes = 0;
    for threshold in [97, 112, 128, 143, 158] {
        let mask = Mask {
            ink: pixels,
            width,
            threshold,
        };
        if let Some(s) = mask.propose(text, g)
            && s != *text
        {
            if candidate.as_ref().is_some_and(|p| *p != s) {
                return;
            }
            candidate = Some(s);
            votes += 1;
        }
    }
    if votes >= 3
        && let Some(s) = candidate
    {
        *text = s
    }
}

/// A serif i calibrates both the x-height and the baseline. Compare the
/// dot pitch and the period width relative to these local measurements.
pub(super) fn serif_ellipsis(text: &str, pixels: &[u8], width: usize) -> bool {
    let Some((before, _)) = text.split_once("...") else {
        return false;
    };
    let position = (before.chars().count() as f32 + 1.5) / text.chars().count() as f32;
    [97, 112, 128, 143, 158]
        .into_iter()
        .filter(|&threshold| {
            let mask = Mask {
                ink: pixels,
                width,
                threshold,
            };
            let boxes = mask.boxes();
            if boxes.len() < 10 {
                return false;
            }
            let mut heights = vec![];
            let mut baseline = vec![];
            for &r in &boxes {
                let h = r.height() as f32;
                let w = r.width() as f32;
                if h < 6.
                    || !(0.29..0.62).contains(&(h / mask.height()))
                    || !(0.30..0.69).contains(&(w / h))
                {
                    continue;
                }
                if !boxes.iter().any(|a| {
                    (0.12..=0.36).contains(&(a.width() as f32 / h))
                        && (0.12..=0.36).contains(&(a.height() as f32 / h))
                        && (0.08..=0.51).contains(&((r.y - a.bottom) as f32 / h))
                        && (r.center() - a.center()).abs() < 0.23 * w
                }) {
                    continue;
                }
                let mass = |y: i32| (r.x..r.end).filter(|&x| mask.on(x, y)).count() as f32 / w;
                let mut center: Vec<_> = (r.y + r.height() / 3..r.y + r.height() * 2 / 3)
                    .map(mass)
                    .collect();
                center.sort_unstable_by(f32::total_cmp);
                if center[center.len() / 2] < 0.56
                    && (r.bottom - 3..r.bottom).any(|y| mass(y) >= 0.79)
                    && (r.y..r.y + 4).any(|y| mass(y) >= 0.52)
                {
                    heights.push(r.height());
                    baseline.push(r.bottom);
                }
            }
            let median = |mut v: Vec<i32>| {
                v.sort_unstable();
                (v[v.len() / 2] + v[(v.len() - 1) / 2]) as f32 * 0.5
            };
            if heights.is_empty() {
                return false;
            }
            let (h, bottom) = (median(heights), median(baseline));
            let dots: Vec<_> = boxes
                .iter()
                .filter(|r| {
                    (r.bottom as f32 - bottom).abs() < 0.11 * h
                        && (0.13..=0.33).contains(&(r.width() as f32 / h))
                        && (0.13..=0.33).contains(&(r.height() as f32 / h))
                        && (0.66..=1.5).contains(&(r.width() as f32 / r.height() as f32))
                })
                .collect();
            let mut groups = dots.windows(3).filter(|g| {
                let pitch = (g[2].center() - g[0].center()) * 0.5;
                let dot = (g[0].width() + g[1].width() + g[2].width()) as f32 / 3.;
                (0.66..0.83).contains(&(pitch / h))
                    && (0.24..0.40).contains(&(dot / pitch))
                    && (g[2].center() + g[0].center() - 2. * g[1].center()).abs() < 0.16 * pitch
            });
            groups
                .next()
                .is_some_and(|g| (g[1].center() / width as f32 - position).abs() < 0.13)
                && groups.next().is_none()
        })
        .take(3)
        .count()
        == 3
}
