use super::Kind;
use crate::Reading;
use anyhow::{Result, ensure};

// Independent lanes shorten the dependency chain for large CJK alphabets.
// A second short pass locates the first maximum, preserving tie order.
#[inline]
fn winner(row: &[f32]) -> (usize, f32) {
    let (chunks, rest) = row.as_chunks::<8>();
    let mut peaks = [f32::NEG_INFINITY; 8];
    for values in chunks {
        for j in 0..8 {
            if values[j] > peaks[j] {
                peaks[j] = values[j];
            }
        }
    }
    let top = peaks
        .iter()
        .chain(rest)
        .copied()
        .fold(f32::NEG_INFINITY, f32::max);
    let id = row.iter().position(|&x| x == top).unwrap_or(0);
    (id, top)
}

pub(super) fn decode(kind: Kind, vocab: &[String], data: &[f32]) -> Result<Reading> {
    let mut text = String::new();
    let mut total = 0.;
    let mut count = 0usize;
    let mut previous = 0;
    let mut peak = 0.;
    let reserved = if kind == Kind::Pleias { 2 } else { 1 };
    for row in data.chunks_exact(vocab.len()) {
        let (id, score) = winner(row);
        ensure!(score.is_finite(), "Invalid CTC scores");
        if id == previous {
            if kind == Kind::Waraqa && id != 0 && score > peak {
                total += score.exp() - peak.exp();
                peak = score;
            }
            continue;
        }
        previous = id;
        if id < reserved {
            continue;
        }
        text.push_str(&vocab[id]);
        count += 1;
        peak = score;
        // The softmax is required only for the retained timesteps. Paddle
        // already emits probabilities and Waraqa emits log probabilities.
        total += match kind {
            Kind::Paddle => score,
            Kind::Waraqa => score.exp(),
            Kind::Pg | Kind::Pleias => row.iter().map(|&v| (v - score).exp()).sum::<f32>().recip(),
        };
    }
    if matches!(kind, Kind::Pg | Kind::Waraqa) {
        text.truncate(text.trim_end().len());
        let skip = text.len() - text.trim_start().len();
        if skip > 0 {
            text.drain(..skip);
        }
    }
    let confidence = total / count.max(1) as f32;
    ensure!(confidence.is_finite(), "Nonfinite OCR confidence");
    Ok(Reading {
        text,
        confidence: confidence.clamp(0., 1.),
    })
}
