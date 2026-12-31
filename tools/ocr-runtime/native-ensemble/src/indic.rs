//! Native optional Gujarati / Gurmukhi readers. Keep all model initialization
//! off the normal path and retain handles between pages of large PDFs.
mod ffi;
mod prepare;
mod rakar;
#[cfg(test)]
mod tests;
mod vote;

use crate::{Line, Reading, fusion};
use anyhow::{Result, ensure};
use ffi::{Api, Reader};
use prepare::Variants;
use rayon::prelude::*;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Arc,
};
use unicode_script::Script::{Gujarati, Gurmukhi};

pub struct Indic {
    root: PathBuf,
    dir: PathBuf,
    api: Option<Arc<Api>>,
    gujarati: Vec<Reader>,
    punjabi: Vec<Reader>,
}

type Hypothesis = (String, u8);

impl Indic {
    pub fn load(root: &Path) -> Result<Self> {
        Ok(Self {
            root: root.to_owned(),
            dir: std::env::current_exe()?.with_file_name("tess"),
            api: None,
            gujarati: Vec::new(),
            punjabi: Vec::new(),
        })
    }

    pub fn refine(&mut self, lines: &[Line], rows: &mut [BTreeMap<String, Reading>]) -> Result<()> {
        ensure!(
            lines.len() == rows.len(),
            "Inconsistent line count for Indic OCR"
        );
        let (key, readers, langs) = match fusion::page_script(rows) {
            Gujarati => (
                "tess-guj",
                &mut self.gujarati,
                [c"best-Gujarati", c"fast-Gujarati"],
            ),
            Gurmukhi => ("tess-pan", &mut self.punjabi, [c"pan", c"fast-pan"]),
            _ => return Ok(()),
        };
        let api = match &self.api {
            Some(api) => api,
            None => self.api.insert(Api::load(&self.dir)?),
        };
        if readers.is_empty() {
            *readers = langs
                .into_iter()
                .map(|lang| Reader::load(api, &self.root, lang))
                .collect::<Result<_>>()?;
        }
        let gujarati = key == "tess-guj";
        for (line, row) in lines.iter().zip(rows) {
            let (w, h) = line.crop.dimensions();
            if w == 0 || h == 0 || w > 4096 || h > 4096 || w * h > 4_194_304 {
                continue;
            }
            let source = ["world", "pg"]
                .into_iter()
                .filter_map(|k| row.get(k))
                .find(|r| !r.text.is_empty())
                .map_or("", |r| r.text.as_str());
            let images = Variants::new(&line.crop);
            let first = [
                (&images.raw, false),
                (&images.scaled, false),
                (&images.trimmed, false),
            ];
            let main = read_many(&mut readers[..2], &first)?;
            let single_token = |s: &str| !s.contains(' ') && s.chars().any(char::is_numeric);
            let currency =
                gujarati && (single_token(source) || main.iter().any(|(s, _)| single_token(s)));
            let unanimous = !images.uneven
                && !currency
                && !main[0].0.is_empty()
                && main
                    .iter()
                    .all(|(s, score)| s == &main[0].0 && *score >= 85);
            let extra = [
                (&images.local, false),
                (&images.local, true),
                (&images.binary, true),
                (&images.raw, true),
            ];
            let aux = if unanimous {
                vec![]
            } else {
                read_many(&mut readers[..2], &extra)?
            };
            // The third Gujarati reader contributes only to currency symbols.
            let mut supplement = Vec::new();
            if currency || (gujarati && aux.iter().any(|(s, _)| single_token(s))) {
                if readers.len() == 2 {
                    readers.push(Reader::load(api, &self.root, c"fast-guj")?);
                }
                for &(img, raw) in first.iter().chain(&extra) {
                    supplement.push(readers[2].read(img, raw)?);
                }
            }
            if let Some(mut result) =
                vote::choose(source, &main, &aux, &supplement, gujarati, images.uneven)
            {
                if gujarati {
                    rakar::revise(&mut result.text, &main, &aux, &images.raw);
                }
                row.insert(key.into(), result);
            }
        }
        Ok(())
    }
}

fn read_many(
    readers: &mut [Reader],
    modes: &[(&image::GrayImage, bool)],
) -> Result<Vec<Hypothesis>> {
    let groups = readers
        .par_iter_mut()
        .map(|reader| {
            modes
                .iter()
                .map(|&(img, raw)| reader.read(img, raw))
                .collect::<Result<Vec<_>>>()
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(groups.into_iter().flatten().collect())
}
