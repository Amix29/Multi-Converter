//! Page-level script priors from normalized strips and their relative geometry.
use crate::{Line, models, recognize::route_input};
use anyhow::{Result, ensure};
use ort::{session::Session, value::Tensor};
use std::path::Path;

pub struct Router(Session, Session);

pub fn rect(line: &Line) -> [f32; 4] {
    line.points.iter().fold(
        [
            f32::INFINITY,
            f32::INFINITY,
            f32::NEG_INFINITY,
            f32::NEG_INFINITY,
        ],
        |[l, t, r, b], &[x, y]| [l.min(x), t.min(y), r.max(x), b.max(y)],
    )
}

impl Router {
    pub fn load(root: &Path) -> Result<Self> {
        Ok(Self(
            models::session(root, "route-enc", 1)?,
            models::session(root, "route-page", 1)?,
        ))
    }

    pub fn run(&mut self, lines: &[Line]) -> Result<Vec<[f32; 5]>> {
        let n = lines.len();
        if n == 0 {
            return Ok(Vec::new());
        }
        ensure!(n <= 1024, "too many lines");
        let bounds: Vec<_> = lines.iter().map(rect).collect();
        let mut heights: Vec<_> = bounds.iter().map(|b| b[3] - b[1]).collect();
        heights.sort_unstable_by(f32::total_cmp);
        let median = ((heights[(n - 1) / 2] + heights[n / 2]) * 0.5).max(1.);
        let span = |i: usize| {
            bounds
                .iter()
                .map(|b| b[i])
                .fold(f32::INFINITY, f32::min)
                .max(0.)
                + bounds.iter().map(|b| b[i + 2]).fold(1., f32::max)
        };
        let (w, h) = (span(0), span(1));
        let stride = lines
            .iter()
            .map(|l| {
                (32. * f64::from(l.crop.width()) / f64::from(l.crop.height())).round_ties_even()
                    as usize
            })
            .max()
            .unwrap_or(32)
            .clamp(32, 512)
            .next_multiple_of(8);
        let mut widths = Vec::with_capacity(n);
        let mut geom = Vec::with_capacity(8 * n);
        let mut logits = Vec::with_capacity(n);
        let mut embeddings = Vec::new();
        for (i, chunk) in lines.chunks(32).enumerate() {
            let mut input = vec![0f32; chunk.len() * 32 * stride];
            widths.clear();

            for (j, line) in chunk.iter().enumerate() {
                let [left, top, right, bottom] = bounds[i * 32 + j];
                let (q, iw) = route_input(&line.crop);
                ensure!(
                    iw > 0 && iw <= stride && q.len() == 32 * iw,
                    "invalid route input"
                );
                let mut histogram = [0u32; 256];
                let mut sum = 0.;
                for (src, dst) in q
                    .chunks_exact(iw)
                    .zip(input[j * 32 * stride..].chunks_exact_mut(stride))
                {
                    dst[..iw].copy_from_slice(src);
                    for &x in src {
                        sum += f64::from(x);
                        histogram[(x * 255.).round() as usize] += 1;
                    }
                }
                let percentile = |p: f32| {
                    let target = (q.len() - 1) as f32 * p;
                    let pick = |rank: u32| {
                        let mut count = 0;
                        for (k, c) in histogram.iter().enumerate() {
                            count += c;
                            if count > rank {
                                return k as f32 / 255.;
                            }
                        }
                        1.
                    };
                    let a = pick(target.floor() as u32);
                    a + (pick(target.ceil() as u32) - a) * target.fract()
                };
                geom.extend_from_slice(&[
                    left / w,
                    top / h,
                    right / w,
                    bottom / h,
                    ((bottom - top) / median).min(4.),
                    (right - left) / w,
                    (sum / q.len() as f64) as f32,
                    percentile(0.95) - percentile(0.05),
                ]);
                widths.push(iw as i64);
            }
            let n = chunk.len();
            let enc=self.0.run(ort::inputs!["x"=>Tensor::from_array(([n,1,32,stride],input))?,"widths"=>Tensor::from_array(([n],widths.clone()))?])?;
            let (shape, emb) = enc[0].try_extract_tensor::<f32>()?;
            ensure!(
                shape.len() == 2 && shape[0] == n as i64 && shape[1] > 0,
                "invalid route embedding"
            );
            embeddings.extend_from_slice(emb);
        }
        let emb = Tensor::from_array(([n, embeddings.len() / n], embeddings))?;
        let outputs = self
            .1
            .run(ort::inputs!["emb"=>emb,"geo"=>Tensor::from_array(([n,8],geom))?])?;
        let (shape, flat) = outputs[0].try_extract_tensor::<f32>()?;
        ensure!(
            shape.len() == 2 && flat.len() == n * 5,
            "unexpected route logits: {shape:?}"
        );
        for values in flat.chunks_exact(5) {
            let max = values.iter().copied().fold(f32::NEG_INFINITY, f32::max);
            let exps: [f32; 5] = std::array::from_fn(|k| (values[k] - max).exp());
            let norm = exps.iter().sum::<f32>();
            ensure!(norm.is_finite() && norm > 0., "invalid routing");
            logits.push(exps.map(|v| v / norm));
        }
        Ok(logits)
    }
}
