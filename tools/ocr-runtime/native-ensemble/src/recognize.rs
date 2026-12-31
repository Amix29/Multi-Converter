//! CPU recognizers. Each session belongs to its worker. Readings are in the
//! network's visual order until the script-specific fusion step.
use crate::Reading;
use anyhow::{Context, Result, bail, ensure};
use image::RgbImage;
use ort::{session::Session, value::Tensor};

mod ctc;
mod pixels;
mod resample;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Paddle,
    Pleias,
    Pg,
    Waraqa,
}

impl Kind {
    fn from_name(name: &str) -> Result<Self> {
        Ok(match name {
            "small" | "latin" | "arabic" | "devanagari" | "korean" | "th" => Self::Paddle,
            "world" | "base" | "rtl" => Self::Pleias,
            "pg" => Self::Pg,
            "waraqa" => Self::Waraqa,
            _ => bail!("Unknown line recognizer: {name}"),
        })
    }

    fn width(self, crop: &RgbImage) -> Result<(usize, usize)> {
        let (w, h) = crop.dimensions();
        ensure!(
            w > 0 && h > 0 && u64::from(w) * u64::from(h) <= 16_777_216,
            "Invalid OCR line size"
        );
        let ratio = f64::from(w) / f64::from(h);
        let width = match self {
            Self::Paddle => (ratio * 48.).ceil().clamp(1., 3200.) as usize,
            Self::Pleias => (ratio * 64.).round_ties_even().clamp(4., 4096.) as usize,
            Self::Waraqa => (ratio * 64.).round_ties_even().clamp(8., 2048.) as usize,
            Self::Pg => ((ratio * 80.).round_ties_even() as usize)
                .clamp(16, 2048)
                .next_multiple_of(4),
        };
        let stride = match self {
            Self::Paddle => width.max(320),
            Self::Pleias => width.next_multiple_of(4),
            Self::Pg => width,
            Self::Waraqa => width.next_multiple_of(4) + 16,
        };
        Ok((width, stride))
    }

    fn capacity(self, stride: usize, classes: usize) -> usize {
        // Quantized CPU kernels may derive their activation range from the
        // full input tensor. Keep the two INT8 readers independent per line.
        let steps = match self {
            Self::Pg | Self::Waraqa => return 1,
            Self::Paddle => stride.div_ceil(8),
            Self::Pleias => stride.div_ceil(4),
        };
        // At most 32 MiB for a batch of logits apart from a single large row.
        (8_388_608 / (steps * classes)).clamp(1, 8)
    }
}

pub fn route_input(crop: &RgbImage) -> (Vec<f32>, usize) {
    if crop.width() == 0 || crop.height() == 0 {
        return (Vec::new(), 0);
    }
    let width = (32. * f64::from(crop.width()) / f64::from(crop.height()))
        .round_ties_even()
        .clamp(8., 512.) as usize;
    let gray = pixels::gray(crop, false);
    let resized = resample::area(&gray, width, 32);
    let values = resized
        .into_iter()
        .map(|v| 1. - f32::from(v) / 255.)
        .collect();
    (values, width)
}

pub fn recognize(
    model: &mut Session,
    name: &str,
    vocab: &[String],
    crop: &RgbImage,
) -> Result<Reading> {
    let kind = Kind::from_name(name)?;
    validate_vocab(kind, vocab)?;
    let (width, stride) = kind.width(crop)?;
    let mut result = Reading::default();
    infer(
        model,
        kind,
        vocab,
        stride,
        &[(0, width, crop)],
        std::slice::from_mut(&mut result),
    )?;
    Ok(result)
}

fn validate_vocab(kind: Kind, vocab: &[String]) -> Result<()> {
    ensure!(
        (2..=65536).contains(&vocab.len()) && vocab[0].is_empty(),
        "Expected CTC blank and labels"
    );
    if kind == Kind::Pleias {
        ensure!(
            vocab.len() >= 3 && vocab[1].is_empty(),
            "Expected two reserved Pleias labels"
        );
    }
    Ok(())
}

pub fn recognize_batch(
    model: &mut Session,
    name: &str,
    vocab: &[String],
    crops: &[&RgbImage],
) -> Result<Vec<Reading>> {
    let kind = Kind::from_name(name)?;
    validate_vocab(kind, vocab)?;
    let mut output = vec![Reading::default(); crops.len()];
    let mut buckets = std::collections::BTreeMap::new();
    for (i, &crop) in crops.iter().enumerate() {
        let (width, stride) = kind.width(crop)?;
        // A wider canvas can alter a prediction even with zero padding.
        // Only group inputs that would have the same shape independently.
        buckets
            .entry(stride)
            .or_insert_with(Vec::new)
            .push((i, width, crop));
    }
    for (stride, group) in buckets {
        for batch in group.chunks(kind.capacity(stride, vocab.len())) {
            infer(model, kind, vocab, stride, batch, &mut output)?;
        }
    }
    Ok(output)
}

fn infer(
    model: &mut Session,
    kind: Kind,
    vocab: &[String],
    stride: usize,
    batch: &[(usize, usize, &RgbImage)],
    output: &mut [Reading],
) -> Result<()> {
    let n = batch.len();
    let (channels, height) = match kind {
        Kind::Paddle => (3, 48),
        Kind::Pg => (1, 80),
        _ => (1, 64),
    };
    let plane = channels * height * stride;
    let mut data = vec![0f32; n * plane];
    for ((_, width, crop), dst) in batch.iter().zip(data.chunks_exact_mut(plane)) {
        pixels::encode(kind, crop, *width, stride, dst);
    }
    let input = Tensor::from_array(([n, channels, height, stride], data))?;
    let lengths = matches!(kind, Kind::Pleias | Kind::Waraqa);
    let values = if lengths {
        let widths: Vec<_> = batch.iter().map(|&(_, w, _)| w as i64).collect();
        let tensor = Tensor::from_array(([n], widths))?;
        model.run(ort::inputs![input, tensor])?
    } else {
        model.run(ort::inputs![input])?
    };
    ensure!(values.len() > usize::from(lengths), "Missing OCR output");
    let (dims, raw) = values[0].try_extract_tensor::<f32>()?;
    let classes = vocab.len();
    ensure!(
        dims.len() == 3 && dims[0] == n as i64 && dims[1] >= 0 && dims[2] == classes as i64,
        "Invalid OCR dimensions {dims:?} for {kind:?} with {classes} labels"
    );
    let steps = dims[1] as usize;
    let sizes = if lengths {
        let (_, counts) = values[1].try_extract_tensor::<i64>()?;
        ensure!(counts.len() == n, "Invalid OCR length vector");
        Some(counts)
    } else {
        None
    };
    for (i, (dest, _, _)) in batch.iter().enumerate() {
        let len = sizes.map_or(steps, |xs| xs[i] as usize);
        ensure!(len <= steps, "OCR length exceeds model time dimension");
        let start = i * steps * classes;
        let logits = raw
            .get(start..start + len * classes)
            .context("Truncated recognizer output")?;
        output[*dest] = ctc::decode(kind, vocab, logits)?;
    }
    Ok(())
}
