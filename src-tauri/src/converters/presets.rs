use super::*;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum ExportSettings {
    Audio {
        #[serde(rename = "sampleRate")]
        sample_rate: u32,
        bits: u8,
        channels: u8,
        bitrate: u32,
        loudness: Option<i8>,
        metadata: bool,
    },
    Image {
        #[serde(rename = "maxWidth")]
        max_width: u32,
        #[serde(rename = "maxHeight")]
        max_height: u32,
        depth: u8,
        quality: u8,
        color: ImageColor,
        #[serde(rename = "keepExif")]
        keep_exif: bool,
        #[serde(default, rename = "stripLocation")]
        strip_location: bool,
    },
    Pdf {
        searchable: bool,
        #[serde(default, rename = "minConfidence")]
        min_confidence: u8,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ImageColor {
    Preserve,
    Srgb,
}

pub(super) fn invalid(message: &str) -> ConvertError {
    ConvertError::Message(message.into())
}

pub(super) fn validate(
    app: &AppHandle,
    job: &ConversionJob,
    source: &crate::registry::Format,
    input: &Path,
) -> Result<()> {
    let settings = job.export_settings.as_ref().expect("export settings");
    if job.video_settings.is_some()
        || job.media_mode != MediaMode::Convert
        || job.quality_profile == QualityProfile::Lossless
    {
        return Err(invalid("Ces réglages exigent un encodage personnalisé."));
    }
    let target = job.target_format.as_str();
    match (settings, source.category_id, target) {
        (ExportSettings::Audio { .. }, "audio" | "video", "wav" | "flac" | "mp3" | "m4a") => {
            media::audio_presets::validate(app, input, target, settings)
        }
        (ExportSettings::Image { .. }, "images", "png" | "jpg" | "webp" | "tiff") => {
            image_conversion::presets::validate(app, input, target, settings)
        }
        (
            ExportSettings::Pdf {
                searchable: true,
                min_confidence,
            },
            "documents",
            "pdf",
        ) if source.id == "pdf"
            && job.operation == ConversionOperation::Convert
            && *min_confidence <= 95 =>
        {
            text::searchable_pdf::validate(app, input)
        }
        _ => Err(invalid(
            "Ce préréglage est incompatible avec le fichier ou le format de sortie.",
        )),
    }
}

pub(super) fn convert(
    app: &AppHandle,
    job: &ConversionJob,
    input: &Path,
    output: &Path,
) -> Result<(&'static str, Vec<ConversionWarning>)> {
    let settings = job.export_settings.as_ref().expect("export settings");
    match settings {
        ExportSettings::Audio { .. } => {
            media::audio_presets::convert(app, job, input, output, settings)?;
            Ok(("ffmpeg", media::source_warnings(app, input, false)?))
        }
        ExportSettings::Image { quality, .. } => Ok((
            if job.target_format == "webp" && *quality < 100 {
                "libvips"
            } else {
                "rust-image"
            },
            image_conversion::presets::convert(app, job, input, output, settings)?,
        )),
        ExportSettings::Pdf { min_confidence, .. } => Ok((
            "pdfium",
            text::searchable_pdf::convert(app, job, input, output, *min_confidence)?,
        )),
    }
}
