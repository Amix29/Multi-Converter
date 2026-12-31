use crate::{
    Line, Reading,
    cascade::Bank,
    detector, fusion,
    layout::{self, Block},
    models,
};
use anyhow::{Result, ensure};
use image::RgbImage;
use ort::session::Session;

use serde::Serialize;
use std::{collections::BTreeMap, path::Path, time::Instant};

pub type Row = BTreeMap<String, Reading>;
pub struct Pipeline {
    detector: Session,
    bank: Bank,
    marks: Session,
    indic: Option<crate::indic::Indic>,
    root: std::path::PathBuf,
    pub full: bool,
}
#[derive(Serialize, Default)]
pub struct Stats {
    pub detection_us: u64,
    pub recognition_us: u64,
    pub fuse_us: u64,
    pub by_model_us: BTreeMap<&'static str, u64>,
    pub regions: usize,
    pub projected: bool,
    pub attempts: u8,
}
pub struct Output {
    pub blocks: Vec<Block>,
    pub stats: Stats,
    pub rows: Vec<Row>,
    pub lines: Vec<Line>,
}

impl Pipeline {
    pub fn load(root: &Path, threads: usize) -> Result<Self> {
        let (detector, bank) = rayon::join(
            || models::session(root, "detector", threads),
            || Bank::load(root),
        );
        Ok(Self {
            detector: detector?,
            bank: bank?,
            full: false,
            marks: models::session(root, "marks", 1)?,
            indic: None,
            root: root.to_owned(),
        })
    }
    pub fn predict(&mut self, image: &RgbImage) -> Result<Output> {
        crate::orientation::read(image, |page| self.upright(page))
    }
    fn upright(&mut self, image: &RgbImage) -> Result<Output> {
        let mut stats = Stats {
            attempts: 1,
            ..Stats::default()
        };
        let mut start = Instant::now();
        if !self.full
            && let Some(lines) = detector::projected(image)
        {
            stats.detection_us = start.elapsed().as_micros() as u64;
            start = Instant::now();
            let fast = self.bank.quick(&lines, &mut stats)?;
            stats.recognition_us = start.elapsed().as_micros() as u64;
            if let Some(rows) = fast {
                stats.projected = true;
                stats.regions = lines.len();
                return self.finish(image, lines, rows, stats);
            }
            start = Instant::now();
        }
        let (mut lines, reduced) = if self.full {
            (detector::detect(image, &mut self.detector)?, false)
        } else {
            detector::detect_adaptive(image, &mut self.detector)?
        };
        stats.detection_us += start.elapsed().as_micros() as u64;
        stats.regions = lines.len();
        let mut rows = vec![Row::new(); lines.len()];
        if lines.is_empty() {
            return Ok(Output {
                blocks: vec![],
                stats,
                rows,
                lines,
            });
        }
        ensure!(lines.len() <= 1024, "too many text regions");
        let mut start = Instant::now();
        self.bank.read(&lines, &mut rows, &mut stats, self.full)?;
        // A Latin identifier can disrupt Gurmukhi alignment. A few pixels of
        // clipping can switch a detached vowel, even with a confident read.
        // Retry only a reduced proposal, and keep it if no region survives.
        if reduced && needs_fine_bounds(&rows) {
            stats.recognition_us += start.elapsed().as_micros() as u64;
            let t = Instant::now();
            let detailed = detector::detect(image, &mut self.detector)?;
            stats.detection_us += t.elapsed().as_micros() as u64;
            start = Instant::now();
            if !detailed.is_empty() {
                ensure!(detailed.len() <= 1024, "too many text regions");
                lines = detailed;
                stats.regions = lines.len();
                rows = vec![Row::new(); lines.len()];
                self.bank.read(&lines, &mut rows, &mut stats, self.full)?;
            }
        }
        self.bank.refine(image, &lines, &mut rows, &mut stats)?;
        if matches!(
            fusion::page_script(&rows),
            unicode_script::Script::Gujarati | unicode_script::Script::Gurmukhi
        ) {
            if self.indic.is_none() {
                self.indic = Some(crate::indic::Indic::load(&self.root)?);
            }
            if let Some(engine) = self.indic.as_mut() {
                engine.refine(&lines, &mut rows)?;
            }
        }
        stats.recognition_us += start.elapsed().as_micros() as u64;
        self.finish(image, lines, rows, stats)
    }
    fn finish(
        &mut self,
        image: &RgbImage,
        lines: Vec<Line>,
        rows: Vec<Row>,
        mut stats: Stats,
    ) -> Result<Output> {
        let start = Instant::now();
        let mut readings = fusion::fuse(&lines, &rows);
        fusion::optical_marks(&lines, &mut readings, &mut self.marks)?;
        fusion::corroborate(&rows, &mut readings);
        for ((line, row), reading) in lines.iter().zip(&rows).zip(&mut readings) {
            if likely_artwork(line, row, reading, image.height()) {
                reading.text.clear();
            }
        }
        let blocks = layout::group(&lines, readings, image.width(), image.height());
        stats.fuse_us = start.elapsed().as_micros() as u64;
        Ok(Output {
            blocks,
            stats,
            rows,
            lines,
        })
    }
}
fn needs_fine_bounds(rows: &[Row]) -> bool {
    rows.iter().any(|row| {
        row.values().any(|r| {
            r.text.chars().any(|c| matches!(c, '਀'..='੿'))
                && r.text.bytes().any(|b| b.is_ascii_alphanumeric())
        })
    })
}
// Large near-square illustrations sometimes produce a placeholder glyph
// in the base reader. Require independent negative evidence before omission.
fn likely_artwork(line: &Line, row: &Row, result: &Reading, height: u32) -> bool {
    let (w, h) = line.crop.dimensions();
    h as f32 > height as f32 * 0.52
        && (w as f32) < 1.8 * h as f32
        && result.confidence < 0.90
        && result.text.chars().count() <= 6
        && row
            .get("base")
            .is_some_and(|r| matches!(r.text.trim(), "☒" | "☐") && r.confidence < 0.7)
        && row
            .get("pg")
            .is_some_and(|r| r.text.trim().chars().count() <= 1 && r.confidence < 0.9)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refine_bounds_for_mixed_gurmukhi_only() {
        let line = |text: &str| {
            Row::from([(
                "world".into(),
                Reading {
                    text: text.into(),
                    confidence: 0.91,
                },
            )])
        };
        assert!(needs_fine_bounds(&[line("ਦਫ਼ਤਰ B7 ਵਿੱਚ")]));
        assert!(!needs_fine_bounds(&[
            line("ਸਭ ਦਾ ਸਵਾਗਤ ਹੈ।"),
            line("Room 12")
        ]));
        assert!(!needs_fine_bounds(&[line("部屋 12")]));
    }
    #[test]
    fn suppress_only_large_uncorroborated_graphics() {
        let line = Line {
            crop: RgbImage::new(340, 460),
            points: [[0.; 2]; 4],
        };
        let mut row = Row::new();
        row.insert(
            "base".into(),
            Reading {
                text: "☒".into(),
                confidence: 0.31,
            },
        );
        row.insert("pg".into(), Reading::default());
        let mut token = Reading {
            text: "x".into(),
            confidence: 0.65,
        };
        assert!(likely_artwork(&line, &row, &token, 590));
        assert!(!likely_artwork(&line, &row, &token, 1000));
        token.confidence = 0.99;
        assert!(!likely_artwork(&line, &row, &token, 590));
        row.remove("pg");
        token.confidence = 0.3;
        assert!(!likely_artwork(&line, &row, &token, 590));
    }
}
