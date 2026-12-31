//! Cascaded recognition. The primary readers always see the same crops.
//! Secondary readers only process unresolved rows and retain their sessions.
use crate::{
    Line, Reading, fusion,
    models::Expert,
    pipeline::{Row, Stats},
    recognize::recognize_batch,
    route::Router,
};
use anyhow::{Context, Result, ensure};
use rayon::prelude::*;
use std::{
    path::{Path, PathBuf},
    time::Instant,
};
use unicode_script::{Script, UnicodeScript};

const PRIMARY: [&str; 4] = ["small", "base", "rtl", "world"];
const SPECIALISTS: [&str; 7] = [
    "pg",
    "latin",
    "arabic",
    "devanagari",
    "korean",
    "th",
    "waraqa",
];
type Reader = (&'static str, Option<Expert>);
pub struct Bank {
    primary: Vec<Reader>,
    experts: Vec<Reader>,
    router: Router,
    root: PathBuf,
}

pub(crate) fn agrees(row: &Row) -> bool {
    let (Some(a), Some(b)) = (row.get("small"), row.get("base")) else {
        return false;
    };
    if !a.text.contains(['・', '?', '!'])
        && !a.text.chars().any(char::is_numeric)
        && a.confidence > 0.985
        && a.text
            .chars()
            .filter(|c| {
                matches!(
                    c.script(),
                    Script::Han | Script::Hiragana | Script::Katakana
                )
            })
            .count()
            >= 2
        && a.text.chars().all(|c| {
            !c.is_alphabetic()
                || matches!(
                    c.script(),
                    Script::Han | Script::Hiragana | Script::Katakana | Script::Common
                )
        })
    {
        return true;
    }
    a.text == b.text
        && !a.text.contains(['\'', '’', '‘', 'ʼ', '\u{0060}'])
        && a.confidence > 0.93
        && b.confidence > 0.93
        && a.text.chars().filter(|c| c.is_alphabetic()).count() >= 3
        && a.text
            .chars()
            .all(|c| !c.is_alphabetic() || c.script() == Script::Latin)
}

fn selected(key: &str, row: &Row, script: Script) -> bool {
    use Script::*;
    // Use both local and page evidence to keep bilingual text legible.
    let supports = |name: &str, s| {
        row.get(name)
            .is_some_and(|r| r.confidence > 0.64 && r.text.chars().any(|c| c.script() == s))
    };
    match key {
        "pg" => true,
        "latin" => script == Latin || supports("base", Latin) || supports("small", Latin),
        "arabic" | "waraqa" => script == Arabic || supports("rtl", Arabic),
        "devanagari" => script == Devanagari || supports("world", Devanagari),
        "th" => script == Thai || supports("world", Thai),
        "korean" => {
            matches!(script, Han | Hangul)
                || supports("small", Hangul)
                || !row
                    .values()
                    .any(|r| r.confidence > 0.9 && r.text.chars().any(char::is_alphabetic))
        }
        _ => false,
    }
}

fn run(
    readers: &mut [Reader],
    root: &Path,
    lines: &[Line],
    indices: &[Vec<usize>],
    rows: &mut [Row],
    stats: &mut Stats,
) -> Result<()> {
    let output = readers
        .par_iter_mut()
        .zip(indices)
        .map(|((key, slot), ix)| {
            if ix.is_empty() {
                return Ok((*key, Vec::new(), 0u64));
            }
            let start = Instant::now();
            if slot.is_none() {
                *slot = Some(Expert::load(root, key)?);
            }
            let expert = slot.as_mut().context("missing expert")?;
            let crops = ix.iter().map(|&i| &lines[i].crop).collect::<Vec<_>>();
            let output = recognize_batch(&mut expert.model, key, &expert.vocab, &crops)
                .with_context(|| format!("recognizing with {key}"))?;
            Ok((*key, output, start.elapsed().as_micros() as u64))
        })
        .collect::<Result<Vec<_>>>()?;
    for ((name, items, time), ix) in output.into_iter().zip(indices) {
        if time > 0 {
            *stats.by_model_us.entry(name).or_default() += time;
        }
        ensure!(items.len() == ix.len(), "short recognition batch");
        for (i, item) in ix.iter().zip(items) {
            rows[*i].insert(name.to_string(), item);
        }
    }
    Ok(())
}
impl Bank {
    pub fn load(root: &Path) -> Result<Self> {
        let (primary, router) = rayon::join(
            || {
                PRIMARY
                    .par_iter()
                    .map(|&key| Ok((key, Some(Expert::load(root, key)?))))
                    .collect::<Result<_>>()
            },
            || Router::load(root),
        );
        Ok(Self {
            primary: primary?,
            router: router?,
            experts: SPECIALISTS.into_iter().map(|k| (k, None)).collect(),
            root: root.to_owned(),
        })
    }
    pub fn quick(&mut self, lines: &[Line], stats: &mut Stats) -> Result<Option<Vec<Row>>> {
        let mut rows = vec![Row::new(); lines.len()];
        let all: Vec<usize> = (0..lines.len()).collect();
        // Do not invoke the page router until the inexpensive proposal is known to have failed.
        run(
            &mut self.primary[..2],
            &self.root,
            lines,
            &[all.clone(), all],
            &mut rows,
            stats,
        )?;
        let safe = rows.iter().zip(lines).all(|(row, line)| {
            agrees(row)
                && !fusion::hook_candidate(&line.crop, &row["small"].text)
                && row["small"].confidence >= 0.985
        });
        Ok(safe.then_some(rows))
    }
    pub fn refine(
        &mut self,
        image: &image::RgbImage,
        lines: &[Line],
        rows: &mut [Row],
        stats: &mut Stats,
    ) -> Result<()> {
        // Only readers using vertical context get a second pass. Keep each
        // alternative in its own slot so script-specific fusion can compare them.
        let pads: &[(&'static str, f64)] = match fusion::page_script(rows) {
            Script::Ethiopic => &[("pg-wide", 0.26)],
            Script::Bengali | Script::Thai => &[("pg-pad", 0.12)],
            Script::Devanagari => &[("pg-pad", 0.12), ("pg-wide", 0.26), ("pg-tight", -0.04)],
            _ => return Ok(()),
        };
        let sampler = crate::detector::MarginSampler::new(image)?;
        let Some((_, Some(pg))) = self.experts.iter_mut().find(|r| r.0 == "pg") else {
            return Ok(());
        };
        for &(name, offset) in pads {
            let start = Instant::now();
            for (row, line) in rows.iter_mut().zip(lines) {
                if !row.contains_key("pg") {
                    continue;
                }
                if name == "pg-tight"
                    && row["pg"].text.chars().any(char::is_alphabetic)
                    && !row
                        .values()
                        .any(|r| r.text.contains(['ऑ', 'अ', 'आ', 'ँ', 'ं']))
                {
                    continue;
                }
                let crop = sampler.crop(line, offset)?;
                let item = crate::recognize::recognize(&mut pg.model, "pg", &pg.vocab, &crop)?;
                row.insert(name.to_owned(), item);
            }
            stats
                .by_model_us
                .insert(name, start.elapsed().as_micros() as u64);
        }
        Ok(())
    }
    pub fn read(
        &mut self,
        lines: &[Line],
        rows: &mut [Row],
        stats: &mut Stats,
        full: bool,
    ) -> Result<()> {
        let all = vec![(0..lines.len()).collect::<Vec<usize>>(); PRIMARY.len()];
        let (probs, reads) = rayon::join(
            || self.router.run(lines),
            || run(&mut self.primary, &self.root, lines, &all, rows, stats),
        );
        reads?;
        for (row, v) in rows.iter_mut().zip(probs?) {
            for (name, confidence) in [("route-rtl", v[2]), ("route-world", v[3])] {
                row.insert(
                    name.to_owned(),
                    Reading {
                        text: String::new(),
                        confidence,
                    },
                );
            }
        }
        let script = fusion::page_script(rows);
        let pending: Vec<usize> = (0..rows.len())
            .filter(|&i| {
                full || !agrees(&rows[i])
                    || fusion::hook_candidate(&lines[i].crop, &rows[i]["small"].text)
            })
            .collect();
        if pending.is_empty() {
            return Ok(());
        }
        let indices: Vec<_> = self
            .experts
            .iter()
            .map(|(key, _)| {
                pending
                    .iter()
                    .copied()
                    .filter(|&i| full || selected(key, &rows[i], script))
                    .collect()
            })
            .collect();
        run(&mut self.experts, &self.root, lines, &indices, rows, stats)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn do_not_skip_context_on_mixed_numbers_or_quotes() {
        for value in [
            "東京 9 番",
            "Version d’essai",
            "Letters' spacing",
            "音楽・芸術",
        ] {
            let mut row = Row::new();
            for name in ["small", "base"] {
                row.insert(
                    name.into(),
                    Reading {
                        text: value.into(),
                        confidence: 1.,
                    },
                );
            }
            assert!(!agrees(&row));
        }
    }
    #[test]
    fn no_shortcut_on_doubt() {
        let mut row = Row::new();
        for name in ["base", "small"] {
            row.insert(
                name.into(),
                Reading {
                    text: "Été  fleuri.".into(),
                    confidence: 0.99,
                },
            );
        }
        assert!(agrees(&row));
        for text in ["Ete  fleuri.", "Été fleuri.", "Été  fleuri", ""] {
            row.get_mut("base").unwrap().text = text.into();
            assert!(!agrees(&row));
        }
        row.get_mut("base").unwrap().text = "Été  fleuri.".into();
        row.get_mut("small").unwrap().confidence = 0.82;
        assert!(!agrees(&row));
    }
}
