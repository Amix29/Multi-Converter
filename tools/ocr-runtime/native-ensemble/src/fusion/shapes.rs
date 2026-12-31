//! Small, detached foreground features (tone marks, dots, strokes).
//! Compute area, bounding box and weighted orientation while labelling.
//! Guard both the pixel and component counts on noisy, untrusted inputs.
use super::optical::Glyph;

#[derive(Clone, Copy, Debug)]
pub(super) struct Shape {
    pub rect: Glyph,
    pub area: usize,
    pub slope: f32,
}

#[derive(Default)]
struct Moments {
    mass: f64,
    x: f64,
    y: f64,
    xx: f64,
    yy: f64,
    xy: f64,
}
impl Moments {
    fn add(&mut self, x: i32, y: i32, v: u8) {
        let x = x as f64;
        let y = y as f64;
        let v = v as f64;
        self.mass += v;
        self.x += x * v;
        self.y += y * v;
        self.xx += x * x * v;
        self.yy += y * y * v;
        self.xy += x * y * v;
    }
    fn correlation(&self) -> f32 {
        let var_x = self.mass * self.xx - self.x * self.x;
        let var_y = self.mass * self.yy - self.y * self.y;
        if var_x <= 0. || var_y <= 0. {
            return 0.;
        }
        ((self.mass * self.xy - self.x * self.y) / (var_x * var_y).sqrt()) as f32
    }
}

pub(super) fn components(pixels: &[u8], width: usize, threshold: u8) -> Vec<Shape> {
    if width == 0 || pixels.is_empty() || pixels.len() > 500_000 {
        return vec![];
    }
    let height = pixels.len() / width;
    let mut pending: Vec<bool> = pixels.iter().map(|&v| v >= threshold).collect();
    let mut stack = Vec::new();
    let mut shapes = Vec::new();
    for i in 0..pixels.len() {
        if !pending[i] {
            continue;
        }
        if shapes.len() >= 1024 {
            return vec![];
        }
        pending[i] = false;
        stack.push(i);
        let mut moments = Moments::default();
        let mut rect = Glyph {
            x: width as i32,
            end: 0,
            y: height as i32,
            bottom: 0,
        };
        let mut area = 0;
        while let Some(k) = stack.pop() {
            let (x, y) = (k % width, k / width);
            for row in y.saturating_sub(1)..=(y + 1).min(height - 1) {
                let start = row * width + x.saturating_sub(1);
                let end = row * width + (x + 1).min(width - 1);
                for (offset, active) in pending[start..=end].iter_mut().enumerate() {
                    if *active {
                        *active = false;
                        stack.push(start + offset)
                    }
                }
            }
            let (x, y) = (x as i32, y as i32);
            area += 1;
            moments.add(x, y, pixels[k]);
            rect.x = rect.x.min(x);
            rect.y = rect.y.min(y);
            rect.end = rect.end.max(x + 1);
            rect.bottom = rect.bottom.max(y + 1);
        }
        shapes.push(Shape {
            rect,
            area,
            slope: moments.correlation(),
        });
    }
    shapes
}

pub(super) fn low_dot(img: &image::RgbImage) -> bool {
    if img.as_raw().len() > 1_500_000 {
        return false;
    }
    let (glyphs, pixels) = super::optical::project_ink(img);
    let Some(last) = glyphs.last() else {
        return false;
    };
    let width = img.width() as usize;
    let top = glyphs.iter().map(|g| g.y).min().unwrap_or_default();
    let height = (glyphs.iter().map(|g| g.bottom).max().unwrap_or_default() - top) as f32;
    if height < 20. {
        return false;
    }
    components(&pixels, width, 121)
        .into_iter()
        .filter(|s| {
            let g = s.rect;
            let a = g.height().min(g.width()) as f32;
            let b = g.height().max(g.width()) as f32;
            if (last.end - g.x) as f32 >= 0.48 * height
                || (g.y - top) as f32 <= 0.58 * height
                || a < 0.045 * height
                || b > 0.18 * height
                || a < 0.58 * b
                || (s.area as f32) < 0.45 * a * b
            {
                return false;
            }
            let start = (g.y - (0.42 * height) as i32).max(0);
            (start..g.y).any(|y| {
                let row = y as usize * width;
                let coverage = pixels[row + g.x as usize..row + g.end as usize]
                    .iter()
                    .filter(|&&v| v > 120)
                    .count();
                coverage as f32 >= 0.65 * g.width() as f32
            })
        })
        .take(2)
        .count()
        == 1
}

#[test]
fn disconnected_components_track_orientation() {
    let pixels = [0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255];
    let parts = components(&pixels, 5, 121);
    assert_eq!(parts.len(), 2);
    assert_eq!(parts[0].slope, -1.);
    assert_eq!(parts[1].slope, 0.);
    assert_eq!(parts[0].area, 3);
}

#[test]
fn low_dot_needs_a_disconnected_compact_mark_under_a_stroke() {
    let test = |x0: u32| {
        let image = image::RgbImage::from_fn(50, 40, |x, y| {
            let stroke = (10..46).contains(&x)
                && ((16..20).contains(&y) || ((5..20).contains(&y) && x < 18));
            let dot = (26..30).contains(&y) && (x0..x0 + 4).contains(&x);
            image::Rgb([if stroke || dot { 0 } else { 255 }; 3])
        });
        low_dot(&image)
    };
    assert!(test(39));
    assert!(!test(25));
    assert!(!test(46));
}
