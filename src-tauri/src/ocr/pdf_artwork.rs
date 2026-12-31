//! Reject spurious readings of large, flat shapes on mixed PDF pages only.
//! A short token, low confidence or a particular alphabet alone never suffices.
use super::super::contracts::OcrPageResultV1;
use image::RgbImage;
use std::path::Path;

pub(super) fn remove_noise(page: &mut OcrPageResultV1, source: &Path) {
    if !suspect(page) {
        return;
    }
    // Only re-read the bounded, internally rendered crop for rare suspicious pages.
    // Uncertain geometry or unreadable image data must preserve the recognition.
    if let Ok(image) = super::super::validation::decode_rendered_page(source)
        && image.width() == page.width
        && image.height() == page.height
        && verified_artwork(page, &image.into_rgb8())
    {
        page.blocks.clear();
        page.text.clear();
    }
}

fn suspect(page: &OcrPageResultV1) -> bool {
    let (w, h) = (page.width as f64, page.height as f64);
    let mut large = false;
    for block in &page.blocks {
        let b = &block.bounding_box;
        if block.native_pdf || block.text.trim().chars().count() > 2 {
            return false;
        }
        if b.width >= w * 0.45 && b.height >= h * 0.12 && block.confidence < 0.90 {
            large = true;
        } else if b.width >= w * 0.18 || b.height >= h * 0.10 {
            return false;
        }
    }
    large
}

fn verified_artwork(page: &OcrPageResultV1, rgb: &RgbImage) -> bool {
    let (width, height) = rgb.dimensions();
    if width.min(height) < 256
        || width.max(height) > 4 * width.min(height)
        || rgb.pixels().any(|p| p.0.into_iter().max().unwrap() < 96)
    {
        return false;
    }
    let reduced;
    let img = if width.max(height) > 1152 {
        let side = width.max(height);
        reduced = image::imageops::thumbnail(
            rgb,
            (width * 1152 / side).max(1),
            (height * 1152 / side).max(1),
        );
        &reduced
    } else {
        rgb
    };
    let (w, h) = (img.width() as usize, img.height() as usize);
    let mut edges = vec![false; w * h];
    let mut histogram = vec![0usize; 4096];
    let mut colored = 0usize;
    for y in 2..h - 2 {
        for x in 2..w - 2 {
            let i = y * w + x;
            let [r, g, b] = img.get_pixel(x as u32, y as u32).0;
            let diff = |offset: usize| {
                let p = img.as_raw();
                (0..3)
                    .map(|k| u16::from(p[(i - offset) * 3 + k].abs_diff(p[(i + offset) * 3 + k])))
                    .sum::<u16>()
            };
            if diff(2) > 55 || diff(w * 2) > 55 {
                for k in [i - w, i, i + w] {
                    edges[k - 1..=k + 1].fill(true);
                }
            } else if r.max(g).max(b) - r.min(g).min(b) >= 32 {
                histogram
                    [usize::from(r >> 4) * 256 + usize::from(g >> 4) * 16 + usize::from(b >> 4)] +=
                    1;
                colored += 1;
            }
        }
    }
    if colored * 30 < w * h {
        return false;
    }
    let mut palette: Vec<[i32; 3]> = Vec::new();
    let mut solid = 0;
    for (i, &count) in histogram.iter().enumerate() {
        if count * 1000 < w * h {
            continue;
        }
        solid += count;
        let color = [(i >> 8) as i32, ((i >> 4) & 15) as i32, (i & 15) as i32];
        if palette
            .iter()
            .all(|other| (0..3).map(|j| (color[j] - other[j]).pow(2)).sum::<i32>() > 6)
        {
            palette.push(color);
        }
    }
    if solid * 10 < colored * 9 || !(3..=12).contains(&palette.len()) {
        return false;
    }
    // Traverse connected outlines in bounded memory. Independent glyphs, dots,
    // dense hatching or a textured scene are reasons to keep the recognized text.
    let mut stack = Vec::new();
    let mut shapes = Vec::new();
    let mut biggest = 0;
    let mut rules = Vec::new();
    for start in 0..edges.len() {
        if !edges[start] {
            continue;
        }
        edges[start] = false;
        stack.push(start);
        let (mut l, mut r, mut t, mut b) = (w, 0, h, 0);
        let mut pixels = 0;
        while let Some(i) = stack.pop() {
            let (x, y) = (i % w, i / w);
            l = l.min(x);
            r = r.max(x);
            t = t.min(y);
            b = b.max(y);
            pixels += 1;
            for k in [i - w, i, i + w] {
                for j in [k - 1, k, k + 1] {
                    if edges[j] {
                        edges[j] = false;
                        stack.push(j);
                    }
                }
            }
        }
        let (a, d) = (r + 1 - l, b + 1 - t);
        if a.min(d) * 30 < w.min(h) {
            // A long coloured separator may itself be read as punctuation.
            // Verify an uninterrupted, uniform stroke across its centre.
            if a * 5 < w || a < 12 * d {
                return false;
            }
            let mid = ((t + b) / 2) as u32;
            let c = img.get_pixel(((l + r) / 2) as u32, mid).0;
            if c.iter().max().unwrap() - c.iter().min().unwrap() < 25
                || (l + 5..r - 4).any(|x| {
                    img.get_pixel(x as u32, mid)
                        .0
                        .into_iter()
                        .zip(c)
                        .any(|(u, v)| u.abs_diff(v) > 16)
                })
            {
                return false;
            }
            rules.push((l, r, t, b));
        } else {
            if pixels * 3 > a * d || pixels > 14 * (a + d) {
                return false;
            }
            shapes.push((l, r, t, b));
            biggest = biggest.max(a * d);
        }
        if shapes.len() + rules.len() > 16 {
            return false;
        }
    }
    if shapes.len() < 3 || biggest * 10 < w * h {
        return false;
    }
    page.blocks.iter().all(|block| {
        let b = &block.bounding_box;
        if b.width >= width as f64 * 0.45 {
            // A large OCR guess in another part of the page is unrelated.
            let (sx, sy) = (w as f64 / width as f64, h as f64 / height as f64);
            return shapes
                .iter()
                .filter(|&&(l, r, t, bottom)| {
                    (l as f64) < (b.x + b.width) * sx
                        && (r as f64) > b.x * sx
                        && (t as f64) < (b.y + b.height) * sy
                        && (bottom as f64) > b.y * sy
                })
                .take(2)
                .count()
                == 2;
        }
        if block.confidence >= 0.9 && block.text.chars().any(char::is_alphanumeric) {
            return false;
        }
        let x = (b.x + 0.5 * b.width) * w as f64 / width as f64;
        let y = (b.y + 0.5 * b.height) * h as f64 / height as f64;
        rules.iter().any(|&(l, r, t, bottom)| {
            x >= l as f64
                && x <= r as f64
                && y + 0.25 * b.height * h as f64 / height as f64 >= t as f64
                && y - 0.25 * b.height * h as f64 / height as f64 <= bottom as f64
        })
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    fn sample() -> (OcrPageResultV1, RgbImage) {
        let page=serde_json::from_value(serde_json::json!({
            "pageNumber":1,"width":800,"height":600,"text":"一","source":"ocr","warnings":[],
            "blocks":[{"text":"一","confidence":0.73,"boundingBox":{"x":2,"y":160,"width":740,"height":346}}]
        })).unwrap();
        let image = RgbImage::from_fn(800, 600, |x, y| {
            Rgb(match (x, y) {
                (80..=360, 90..=97) | (60..=380, 210..=460) => [72, 152, 180],
                (455..=590, 230..=376) => [189, 122, 56],
                (639..=766, 290..=480) => [142, 112, 206],
                _ => [252; 3],
            })
        });
        (page, image)
    }
    #[test]
    fn large_weak_guess_over_flat_shapes_does_not_create_text() {
        let (mut page, img) = sample();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("illustration.png");
        img.save(&file).unwrap();
        remove_noise(&mut page, &file);
        assert!(page.blocks.is_empty() && page.text.is_empty());
    }
    #[test]
    fn independent_glyph_is_preserved_even_if_it_resembles_a_rule() {
        let (mut page, img) = sample();
        let mut glyph = page.blocks[0].clone();
        glyph.confidence = 0.99;
        glyph.text = "—".to_owned();
        let b = &mut glyph.bounding_box;
        b.x = 135.;
        b.y = 80.;
        b.width = 21.;
        b.height = 24.;
        page.blocks.push(glyph);
        assert!(verified_artwork(&page, &img));
        page.blocks[1].text = "1".to_owned();
        assert!(!verified_artwork(&page, &img));
        page.blocks[1].text = "—".to_owned();
        page.blocks[1].bounding_box.y = 34.;
        assert!(!verified_artwork(&page, &img));
        page.blocks.pop();
        page.blocks[0].bounding_box.y = 20.;
        page.blocks[0].bounding_box.height = 90.;
        assert!(!verified_artwork(&page, &img));
    }
    #[test]
    fn retain_dark_ink_coloured_letters_and_texture() {
        let (p, img) = sample();
        let mut with_ink = img.clone();
        with_ink.put_pixel(80, 210, Rgb([42, 45, 43]));
        assert!(!verified_artwork(&p, &with_ink));
        let mut with_text = img.clone();
        for y in 40..78 {
            for x in 600..625 {
                if x < 604 || y < 44 || (56..61).contains(&y) {
                    with_text.put_pixel(x, y, Rgb([243, 98, 160]));
                }
            }
        }
        assert!(!verified_artwork(&p, &with_text));
        let texture = RgbImage::from_fn(800, 600, |x, y| {
            Rgb([148, (x % 255) as u8, (y % 255) as u8])
        });
        assert!(!verified_artwork(&p, &texture));
    }
    #[test]
    fn retain_confident_or_long_text_and_unreadable_sources() {
        let (mut page, _) = sample();
        remove_noise(&mut page, Path::new("missing"));
        assert_eq!(page.blocks.len(), 1);
        page.blocks[0].confidence = 0.9;
        assert!(!suspect(&page));
        page.blocks[0].confidence = 0.21;
        page.blocks[0].text = "سلام".into();
        assert!(!suspect(&page));
        page.blocks[0].text = "A".into();
        page.blocks[0].native_pdf = true;
        assert!(!suspect(&page));
    }
}
