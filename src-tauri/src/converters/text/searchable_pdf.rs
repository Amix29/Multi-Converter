use super::*;
use crate::converters::presets::invalid;
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, dictionary};
use std::collections::{BTreeMap, BTreeSet};

const MAX_FILE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_CHARACTERS: usize = 2_000_000;

pub(in crate::converters) fn validate(app: &AppHandle, input: &Path) -> Result<()> {
    engine_path(app, "pdfium")?;
    if input.metadata()?.len() > MAX_FILE_BYTES {
        return Err(invalid(
            "Le PDF dépasse la limite de 128 Mio pour l’ajout d’une couche texte.",
        ));
    }
    Ok(())
}

pub(in crate::converters) fn check_document(input: &Path) -> Result<()> {
    load_document(input).map(|_| ())
}

fn load_document(input: &Path) -> Result<Document> {
    let document = Document::load(input).map_err(pdf_error)?;
    if document.is_encrypted()
        || document
            .objects
            .values()
            .any(|object| object.as_dict().is_ok_and(|dict| dict.has(b"ByteRange")))
    {
        return Err(invalid(
            "Un PDF chiffré ou signé ne peut pas recevoir une couche OCR.",
        ));
    }
    Ok(document)
}

pub(in crate::converters) fn convert(
    app: &AppHandle,
    job: &ConversionJob,
    input: &Path,
    output: &Path,
    min_confidence: u8,
) -> Result<Vec<ConversionWarning>> {
    let mut document = load_document(input)?;
    let state = app.state::<crate::ocr::OcrState>().inner().clone();
    let mut recognized = state
        .recognize_pdf(app, input, &job.id)
        .map_err(invalid_owned)?;
    let threshold = f64::from(min_confidence) / 100.0;
    let mut filtered_warnings = Vec::new();
    for page in recognized
        .pages
        .iter_mut()
        .filter(|page| page.source == "ocr")
    {
        // The original PDF already supplies these blocks. Only add the scan.
        page.blocks.retain(|block| !block.native_pdf);
        let before = page.blocks.len();
        page.blocks.retain(|block| block.confidence >= threshold);
        if before != page.blocks.len() {
            filtered_warnings.push(ConversionWarning {
                code: "ocr-confidence-filtered".into(),
                message: "Des lignes sous le seuil de confiance ont été écartées.".into(),
                page_number: Some(page.page_number),
            });
        }
    }
    let pages = document.get_pages();
    let total: usize = recognized
        .pages
        .iter()
        .filter(|page| page.source == "ocr")
        .flat_map(|page| &page.blocks)
        .map(|block| block.text.chars().count())
        .sum();
    if total > MAX_CHARACTERS {
        return Err(invalid(
            "La couche de texte OCR dépasse la limite de caractères.",
        ));
    }
    let mut fonts = Vec::new();
    let character_map = make_fonts(
        &mut document,
        recognized
            .pages
            .iter()
            .filter(|page| page.source == "ocr")
            .flat_map(|page| page.blocks.iter().flat_map(|block| block.text.chars())),
        &mut fonts,
    );
    for page in recognized
        .pages
        .iter()
        .filter(|page| page.source == "ocr" && !page.blocks.is_empty())
    {
        check_cancelled(&job.id)?;
        let id = *pages
            .get(&page.page_number)
            .ok_or_else(|| invalid("Page OCR introuvable."))?;
        let geometry = page_geometry(&document, id)?;
        let names = page_fonts(&mut document, id, &fonts)?;
        let mut content = String::new();
        use std::fmt::Write as _;
        for block in &page.blocks {
            let b = &block.bounding_box;
            let x = (b.x / f64::from(page.width)).clamp(0.0, 1.0);
            let y = (1.0 - (b.y + b.height * 0.83) / f64::from(page.height)).clamp(0.0, 1.0);
            let length = block.text.chars().count() as f64;
            if length == 0.0 {
                continue;
            }
            let size = (b.height * geometry.visual_height() / f64::from(page.height)).max(1.0);
            let scale = (100.0 * b.width * geometry.visual_width()
                / (f64::from(page.width) * size * length))
                .max(1.0);
            let [a, b, c, d, e, f] = geometry.text_matrix(x, y);
            let _ = writeln!(
                content,
                "BT 3 Tr {scale:.5} Tz {a} {b} {c} {d} {e:.5} {f:.5} Tm"
            );
            let mut active = None;
            for ch in block.text.chars() {
                let (font, code) = character_map[&ch];
                if active != Some(font) {
                    if active.is_some() {
                        content.push_str("> Tj\n");
                    }
                    let _ = write!(content, "/{} {size:.4} Tf <", names[font]);
                    active = Some(font);
                }
                let _ = write!(content, "{code:02X}");
            }
            content.push_str("> Tj ET\n");
        }
        append_text_layer(&mut document, id, content.into_bytes())?;
    }
    emit_progress(app, &job.id, 94, "Ajout de la couche texte");
    if total == 0 {
        fs::copy(input, output)?;
    } else {
        document.save(output)?;
    }
    filtered_warnings.extend(
        recognized
            .warnings
            .into_iter()
            .map(|warning| ConversionWarning {
                code: warning.code,
                message: warning.message,
                page_number: warning.page_number,
            }),
    );
    Ok(filtered_warnings)
}

fn invalid_owned(message: String) -> ConvertError {
    ConvertError::Message(message)
}

fn pdf_error(error: lopdf::Error) -> ConvertError {
    invalid(&format!("PDF illisible : {error}"))
}

fn append_text_layer(document: &mut Document, id: ObjectId, content: Vec<u8>) -> Result<()> {
    let original = document.get_page_contents(id);
    let mut streams = Vec::with_capacity(original.len() + 2);
    if !original.is_empty() {
        let save = document.add_object(Stream::new(Dictionary::new(), b"q\n".to_vec()));
        streams.push(Object::Reference(save));
        streams.extend(original.into_iter().map(Object::Reference));
    }
    let layer = if streams.is_empty() {
        content
    } else {
        [b"\nQ\n".as_slice(), &content].concat()
    };
    let layer = document.add_object(Stream::new(Dictionary::new(), layer));
    streams.push(Object::Reference(layer));
    document
        .get_dictionary_mut(id)
        .map_err(pdf_error)?
        .set("Contents", streams);
    Ok(())
}

fn make_fonts(
    document: &mut Document,
    chars: impl Iterator<Item = char>,
    fonts: &mut Vec<ObjectId>,
) -> BTreeMap<char, (usize, u8)> {
    use std::fmt::Write as _;
    let unique: Vec<_> = chars.collect::<BTreeSet<_>>().into_iter().collect();
    let mut map = BTreeMap::new();
    if unique.is_empty() {
        return map;
    }
    // Keep an empty glyph with a real bounding box so readers can select rotated text.
    let glyph = document.add_object(Stream::new(
        Dictionary::new(),
        b"1000 0 0 -200 1000 800 d1".to_vec(),
    ));
    for slice in unique.chunks(250) {
        let mut cmap = String::from(
            "/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /MultiConverterOCR def /CMapType 2 def\n1 begincodespacerange <01> <FA> endcodespacerange\n",
        );
        let mut char_procs = Dictionary::new();
        let mut differences = vec![1.into()];
        for (start, group) in slice.chunks(100).enumerate() {
            let _ = writeln!(cmap, "{} beginbfchar", group.len());
            for (index, ch) in group.iter().enumerate() {
                let code = (start * 100 + index + 1) as u8;
                let name = format!("g{code}");
                char_procs.set(name.as_bytes(), glyph);
                differences.push(Object::Name(name.into_bytes()));
                map.insert(*ch, (fonts.len(), code));
                let _ = write!(cmap, "<{code:02X}> <");
                for unit in ch.encode_utf16(&mut [0; 2]) {
                    let _ = write!(cmap, "{unit:04X}");
                }
                cmap.push_str(">\n");
            }
            cmap.push_str("endbfchar\n");
        }
        cmap.push_str("endcmap CMapName currentdict /CMap defineresource pop end end\n");
        let cmap = document.add_object(Stream::new(Dictionary::new(), cmap.into_bytes()));
        fonts.push(document.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type3", "FontBBox" => vec![0.into(),(-200).into(),1000.into(),800.into()],
            "FontMatrix" => vec![0.001.into(),0.into(),0.into(),0.001.into(),0.into(),0.into()],
            "CharProcs" => char_procs, "Encoding" => dictionary! { "Type" => "Encoding", "Differences" => differences },
            "FirstChar" => 1, "LastChar" => slice.len() as i64, "Widths" => vec![1000.into(); slice.len()],
            "Resources" => Dictionary::new(), "ToUnicode" => cmap,
        }));
    }
    map
}

fn inherited(document: &Document, mut id: ObjectId, key: &[u8]) -> lopdf::Result<Option<Object>> {
    let mut visited = HashSet::new();
    while visited.insert(id) {
        let dict = document.get_dictionary(id)?;
        if let Ok(value) = dict.get(key) {
            return document
                .dereference(value)
                .map(|(_, object)| Some(object.clone()));
        }
        let Ok(parent) = dict.get(b"Parent").and_then(Object::as_reference) else {
            return Ok(None);
        };
        id = parent;
    }
    Err(lopdf::Error::ReferenceCycle(id))
}

fn page_fonts(document: &mut Document, id: ObjectId, fonts: &[ObjectId]) -> Result<Vec<String>> {
    let mut resources = inherited(document, id, b"Resources")
        .map_err(pdf_error)?
        .map_or_else(|| Ok(Dictionary::new()), |value| value.as_dict().cloned())
        .map_err(pdf_error)?;
    let mut entries = match resources.get(b"Font") {
        Ok(font) => document
            .dereference(font)
            .and_then(|(_, value)| value.as_dict().cloned())
            .map_err(pdf_error)?,
        Err(_) => Dictionary::new(),
    };
    let mut names = Vec::with_capacity(fonts.len());
    let mut index = 0;
    for &font in fonts {
        let name = loop {
            index += 1;
            let name = format!("MCocr{index}");
            if !entries.has(name.as_bytes()) {
                break name;
            }
        };
        entries.set(name.as_bytes(), font);
        names.push(name);
    }
    resources.set("Font", entries);
    document
        .get_dictionary_mut(id)
        .map_err(pdf_error)?
        .set("Resources", resources);
    Ok(names)
}

struct PageGeometry {
    left: f64,
    bottom: f64,
    width: f64,
    height: f64,
    rotation: i64,
}

fn page_geometry(document: &Document, id: ObjectId) -> Result<PageGeometry> {
    let media = inherited(document, id, b"MediaBox").map_err(pdf_error)?;
    let bbox = inherited(document, id, b"CropBox")
        .map_err(pdf_error)?
        .or(media)
        .ok_or_else(|| invalid("Dimensions de page PDF introuvables."))?;
    let coordinates = bbox.as_array().map_err(pdf_error)?;
    let values = coordinates
        .iter()
        .map(|value| value.as_float().map(f64::from))
        .collect::<lopdf::Result<Vec<_>>>()
        .map_err(pdf_error)?;
    let [left, bottom, right, top] = values.as_slice() else {
        return Err(invalid("Dimensions de page PDF invalides."));
    };
    let rotation = inherited(document, id, b"Rotate")
        .map_err(pdf_error)?
        .and_then(|value| value.as_i64().ok())
        .unwrap_or_default()
        .rem_euclid(360);
    if !matches!(rotation, 0 | 90 | 180 | 270)
        || values.iter().any(|n| !n.is_finite())
        || right <= left
        || top <= bottom
    {
        return Err(invalid("Dimensions ou rotation de page PDF invalides."));
    }
    Ok(PageGeometry {
        left: *left,
        bottom: *bottom,
        width: right - left,
        height: top - bottom,
        rotation,
    })
}

impl PageGeometry {
    fn visual_width(&self) -> f64 {
        if self.rotation % 180 == 0 {
            self.width
        } else {
            self.height
        }
    }
    fn visual_height(&self) -> f64 {
        if self.rotation % 180 == 0 {
            self.height
        } else {
            self.width
        }
    }
    fn text_matrix(&self, x: f64, y: f64) -> [f64; 6] {
        let (a, b, c, d, u, v) = match self.rotation {
            90 => (0., 1., -1., 0., 1. - y, x),
            180 => (-1., 0., 0., -1., 1. - x, 1. - y),
            270 => (0., -1., 1., 0., y, 1. - x),
            _ => (1., 0., 0., 1., x, y),
        };
        [
            a,
            b,
            c,
            d,
            self.left + u * self.width,
            self.bottom + v * self.height,
        ]
    }
}
