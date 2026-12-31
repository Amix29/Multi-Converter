//! Locate painted image regions in PDF coordinates. PDFium remains responsible
//! for rendering (including clipping, masks and rotation) and decoding text.
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, content::Content};
use std::io::Read;

type Matrix = [f64; 6];
const IDENTITY: Matrix = [1., 0., 0., 1., 0., 0.];
const MAX_COMMAND_BYTES: usize = 8 * 1024 * 1024;
const MAX_REGIONS: usize = 512;

#[derive(Default, Debug, Clone)]
pub(super) struct Layout {
    // All coordinates are fractions of the visible page, from its top left.
    pub images: Vec<[f64; 4]>,
    pub baselines: Vec<[f64; 3]>,
    hidden: Vec<[f64; 2]>,
    budget: usize,
}

fn point([a, b, c, d, e, f]: Matrix, x: f64, y: f64) -> [f64; 2] {
    [a * x + c * y + e, b * x + d * y + f]
}

fn combine([a, b, c, d, e, f]: Matrix, [u, v, w, x, y, z]: Matrix) -> Matrix {
    [
        a * u + c * v,
        b * u + d * v,
        a * w + c * x,
        b * w + d * x,
        a * y + c * z + e,
        b * y + d * z + f,
    ]
}

fn nums<const N: usize>(args: &[Object]) -> Option<[f64; N]> {
    if args.len() != N {
        return None;
    }
    let mut values = [0.; N];
    for (out, arg) in values.iter_mut().zip(args) {
        *out = f64::from(arg.as_float().ok()?);
        if !out.is_finite() {
            return None;
        }
    }
    Some(values)
}

fn inherited<'a>(doc: &'a Document, mut id: ObjectId, key: &[u8]) -> Option<&'a Object> {
    for _ in 0..64 {
        let d = doc.get_dictionary(id).ok()?;
        if d.has(key) {
            return d.get_deref(key, doc).ok();
        }
        id = d.get(b"Parent").ok()?.as_reference().ok()?;
    }
    None
}

fn visual(doc: &Document, id: ObjectId) -> Option<Matrix> {
    let rect = inherited(doc, id, b"CropBox").or_else(|| inherited(doc, id, b"MediaBox"))?;
    let [l, b, r, t] = nums(rect.as_array().ok()?)?;
    if r <= l || t <= b {
        return None;
    }
    let (sx, sy) = (1. / (r - l), 1. / (t - b));
    let rot = inherited(doc, id, b"Rotate")
        .and_then(|v| v.as_i64().ok())
        .unwrap_or_default();
    match rot.rem_euclid(360) {
        0 => Some([sx, 0., 0., -sy, -l * sx, t * sy]),
        90 => Some([0., sx, sy, 0., -b * sy, -l * sx]),
        180 => Some([-sx, 0., 0., sy, r * sx, -b * sy]),
        270 => Some([0., -sx, -sy, 0., t * sy, r * sx]),
        _ => None,
    }
}

// Decode only drawing commands. Raster bytes never go through this parser.
fn commands(stream: &Stream, budget: &mut usize) -> Option<Vec<u8>> {
    let bytes = if !stream.dict.has(b"Filter") {
        if stream.content.len() > *budget {
            return None;
        }
        stream.content.clone()
    } else if matches!(
        stream.filters().ok()?.as_slice(),
        [b"FlateDecode"] | [b"Fl"]
    ) {
        let mut bytes = Vec::new();
        flate2::read::ZlibDecoder::new(stream.content.as_slice())
            .take(*budget as u64 + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        bytes
    } else {
        return None;
    };
    *budget = budget.checked_sub(bytes.len())?;
    Some(bytes)
}

fn covered_by_text(rect: &[f64; 4], hidden: &[[f64; 2]]) -> bool {
    let [l, t, r, b] = *rect;
    let mut bands = [false; 3];
    for &[x, y] in hidden {
        if (l..=r).contains(&x) && (t..=b).contains(&y) {
            let band = (((y - t) / (b - t) * 3.) as usize).min(2);
            bands[band] = true;
            if bands.iter().all(|v| *v) {
                return true;
            }
        }
    }
    false
}

impl Layout {
    pub fn read(doc: &Document, id: ObjectId) -> Option<Self> {
        let resources = inherited(doc, id, b"Resources")?.as_dict().ok()?;
        let mut layout = Self {
            budget: MAX_COMMAND_BYTES,
            ..Self::default()
        };
        let mut data = Vec::new();
        let streams = doc.get_page_contents(id);
        if streams.len() > 4096 {
            return None;
        }
        for sid in streams {
            let stream = doc.get_object(sid).ok()?.as_stream().ok()?;
            data.extend(commands(stream, &mut layout.budget)?);
            data.push(b'\n');
        }
        layout.visit(doc, resources, visual(doc, id)?, &data, 0)?;
        // A searchable scan can use many tiny, invisible words instead of
        // one text operator per PDFium line. Keep that layer as-is if it
        // covers the height of the image. Never let a watermark or title
        // suppress a separate scan on the same page.
        layout
            .images
            .retain(|rect| !covered_by_text(rect, &layout.hidden));
        (!layout.images.is_empty()).then_some(layout)
    }

    fn image(&mut self, ctm: Matrix) {
        let xy = [[0., 0.], [1., 0.], [0., 1.], [1., 1.]].map(|[x, y]| point(ctm, x, y));
        let (mut l, mut t, mut r, mut b) = (1_f64, 1_f64, 0_f64, 0_f64);
        for [x, y] in xy {
            l = l.min(x);
            t = t.min(y);
            r = r.max(x);
            b = b.max(y);
        }
        // A transform may paint partly outside the CropBox. Even a rounding
        // error at the right edge can turn ceil(x * width) into width + 1.
        let (l, t, r, b) = (l.max(0.), t.max(0.), r.min(1.), b.min(1.));
        if l < r && t < b {
            self.images.push([l, t, r, b]);
        }
    }

    fn visit(
        &mut self,
        doc: &Document,
        res: &Dictionary,
        mut ctm: Matrix,
        data: &[u8],
        depth: usize,
    ) -> Option<()> {
        if depth > 12 {
            return None;
        }
        let mut stack = Vec::new();
        let mut line = IDENTITY;
        let mut hidden = false;
        let (mut size, mut leading) = (12_f64, 0_f64);
        let xobjects = res
            .get_deref(b"XObject", doc)
            .and_then(Object::as_dict)
            .ok();
        for op in Content::decode(data).ok()?.operations {
            self.budget = self.budget.checked_sub(16)?;
            if self.images.len() > MAX_REGIONS || self.baselines.len() > 16384 || stack.len() > 128
            {
                return None;
            }
            let args = &op.operands;
            match op.operator.as_str() {
                "q" => stack.push((ctm, size, leading, hidden)),
                "Q" => (ctm, size, leading, hidden) = stack.pop()?,
                "Tr" => hidden = nums::<1>(args)?[0] == 3.,
                "cm" => ctm = combine(ctm, nums(args)?),
                "BI" => self.image(ctm),
                "Do" => {
                    let name = args.first()?.as_name().ok()?;
                    let Some(stream) = xobjects
                        .and_then(|x| x.get_deref(name, doc).ok())
                        .and_then(|v| v.as_stream().ok())
                    else {
                        continue;
                    };
                    match stream.dict.get(b"Subtype").and_then(Object::as_name).ok() {
                        Some(b"Image") => self.image(ctm),
                        Some(b"Form") => {
                            let matrix = stream
                                .dict
                                .get(b"Matrix")
                                .and_then(Object::as_array)
                                .ok()
                                .and_then(|a| nums(a))
                                .unwrap_or(IDENTITY);
                            let nested = stream
                                .dict
                                .get_deref(b"Resources", doc)
                                .and_then(Object::as_dict)
                                .unwrap_or(res);
                            let bytes = commands(stream, &mut self.budget)?;
                            self.visit(doc, nested, combine(ctm, matrix), &bytes, depth + 1)?;
                        }
                        _ => {}
                    }
                }
                "BT" => line = IDENTITY,
                "Tf" => size = f64::from(args.get(1)?.as_float().ok()?),
                "Tm" => line = nums(args)?,
                "TL" => leading = nums::<1>(args)?[0],
                "Td" | "TD" => {
                    let [x, y] = nums(args)?;
                    if op.operator == "TD" {
                        leading = -y;
                    }
                    line = combine(line, [1., 0., 0., 1., x, y]);
                }
                "T*" | "'" | "\"" => line = combine(line, [1., 0., 0., 1., 0., -leading]),
                _ => {}
            }
            if matches!(op.operator.as_str(), "Tj" | "TJ" | "'" | "\"") {
                let m = combine(ctm, line);
                let [x, y] = point(m, 0., 0.);
                let h = (size * m[3]).abs().max(0.001);
                if (0.0..=1.0).contains(&x)
                    && (0.0..=1.0).contains(&y)
                    && self
                        .baselines
                        .last()
                        .is_none_or(|a| (a[1] - y).abs() > h * 0.4)
                {
                    self.baselines.push([x, y, h.min(1.)]);
                    if hidden {
                        self.hidden.push([x, y]);
                    }
                }
            }
        }
        Some(())
    }
}
