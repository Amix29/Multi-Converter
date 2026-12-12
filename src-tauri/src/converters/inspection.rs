use super::*;
use base64::Engine;

mod sample;
#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SizeRequest {
    pub id: String,
    pub input_path: String,
    pub target_format: String,
    #[serde(default)]
    pub quality_profile: QualityProfile,
    #[serde(default)]
    pub media_mode: MediaMode,
    #[serde(default)]
    pub operation: ConversionOperation,
    #[serde(default)]
    pub ico_settings: Option<crate::converters::IcoSettings>,
    #[serde(default)]
    pub video_settings: Option<VideoSettings>,
    #[serde(default)]
    pub export_settings: Option<ExportSettings>,
    #[serde(default)]
    pub validate_only: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SizeEstimate {
    pub input_bytes: u64,
    pub output_bytes: u64,
    pub estimated: bool,
}

#[derive(Serialize)]
pub(crate) struct ImagePreview {
    pub image: String,
    pub width: u32,
    pub height: u32,
}

fn source(path: &str) -> Result<PathBuf> {
    let path = Path::new(path);
    if !path.is_absolute() || !path.is_file() {
        return Err(ConvertError::Message("Invalid local source".into()));
    }
    Ok(path.canonicalize()?)
}

/// A disposable conversion uses the production engine and preset. It never
/// returns an output path or reuses a user's destination directory.
pub(crate) fn measure(
    app: &AppHandle,
    request: SizeRequest,
    registration: ActiveConversion,
) -> Result<SizeEstimate> {
    let input = source(&request.input_path)?;
    let metadata = input.metadata()?;
    let extension = input
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or_default();
    let format = get_format_by_extension(extension)
        .ok_or_else(|| ConvertError::Message("Unsupported source".into()))?;
    if request.operation == ConversionOperation::Compress {
        compression::validate(format.id, &request.target_format, request.media_mode)?;
    }
    let advertised = get_targets_for_extension(extension)
        .iter()
        .any(|target| target.format == request.target_format);
    let custom_same_format =
        format.id == request.target_format && request.export_settings.is_some();
    if !(advertised || custom_same_format) {
        return Err(ConvertError::Message("Unsupported target".into()));
    }
    let media = matches!(format.category_id, "audio" | "video")
        || (format.id == "gif" && gif_is_animated(&input)?);
    if !media && metadata.len() > 128 * 1024 * 1024 {
        return Err(ConvertError::Message(
            "Source too large for background calculation".into(),
        ));
    }
    let temp = || crate::private_temp::builder("mc-size-").tempdir();
    let output_bytes;
    let estimated;
    if request.ico_settings.is_some() && request.target_format != "ico" {
        return Err(ConvertError::Message("Réglages ICO incompatibles.".into()));
    }
    if request.target_format == "ico" {
        if media
            || request.video_settings.is_some()
            || request.export_settings.is_some()
            || request.media_mode != MediaMode::Convert
        {
            return Err(ConvertError::Message("Réglages ICO incompatibles.".into()));
        }
        output_bytes = request.ico_settings.unwrap_or_default().output_bytes()?;
        estimated = false;
    } else if request.export_settings.is_some() {
        let temp = temp()?;
        let job = ConversionJob {
            id: request.id.clone(),
            input_path: input.to_string_lossy().into_owned(),
            target_format: request.target_format,
            output_dir: Some(temp.path().to_string_lossy().into_owned()),
            batch_concurrency: Some(2),
            quality_profile: request.quality_profile,
            media_mode: request.media_mode,
            operation: request.operation,
            ico_settings: request.ico_settings,
            video_settings: request.video_settings,
            export_settings: request.export_settings,
        };
        if request.validate_only {
            presets::validate(app, &job, &format, &input)?;
            if matches!(job.export_settings, Some(ExportSettings::Pdf { .. })) {
                text::searchable_pdf::check_document(&input)?;
            }
            output_bytes = 0;
        } else {
            output_bytes = convert_registered(app, job, registration)?.output_bytes;
        }
        estimated = false;
    } else if request.video_settings.is_some() {
        if format.category_id != "video"
            || request.media_mode != MediaMode::Convert
            || request.quality_profile == QualityProfile::Lossless
        {
            return Err(ConvertError::Message(
                "Ces réglages exigent un réencodage vidéo.".into(),
            ));
        }
        output_bytes = media::advanced::estimate(app, &request, &input, temp()?.path())?;
        estimated = true;
    } else if request.validate_only {
        return Err(ConvertError::Message("Réglages vidéo requis.".into()));
    } else if media {
        let duration = sample::duration(app, &input)?;
        output_bytes = sample::measure(app, &request, &input, temp()?.path(), duration)?;
        estimated = true;
    } else {
        let temp = temp()?;
        output_bytes = convert_registered(
            app,
            ConversionJob {
                id: request.id.clone(),
                input_path: input.to_string_lossy().into_owned(),
                target_format: request.target_format,
                output_dir: Some(temp.path().to_string_lossy().into_owned()),
                batch_concurrency: Some(2),
                quality_profile: request.quality_profile,
                media_mode: request.media_mode,
                operation: request.operation,
                ico_settings: request.ico_settings,
                video_settings: None,
                export_settings: None,
            },
            registration,
        )?
        .output_bytes;
        estimated = false;
    }
    // Do not publish a measurement if the source changed while being read.
    let after = input.metadata()?;
    if after.len() != metadata.len() || after.modified()? != metadata.modified()? {
        return Err(ConvertError::Message("Source changed".into()));
    }
    Ok(SizeEstimate {
        input_bytes: metadata.len(),
        output_bytes: if request.operation == ConversionOperation::Compress {
            output_bytes.min(metadata.len())
        } else {
            output_bytes
        },
        estimated,
    })
}

pub(crate) fn preview(app: &AppHandle, path: &str) -> Result<ImagePreview> {
    let input = source(path)?;
    let format = get_format_by_extension(
        input
            .extension()
            .and_then(OsStr::to_str)
            .unwrap_or_default(),
    )
    .ok_or_else(|| ConvertError::Message("Unsupported image".into()))?;
    if format.category_id != "images" || input.metadata()?.len() > 128 * 1024 * 1024 {
        return Err(ConvertError::Message("Invalid image preview source".into()));
    }
    let _lease = resources::for_conversion(&input, "rust-image", "images", "image-preview")?;
    let image = match image_conversion::read_integrated_image(&input) {
        Ok(image) => image,
        Err(_) => {
            let temp = crate::private_temp::builder("mc-image-preview-").tempdir()?;
            let png = temp.path().join("preview.png");
            convert_with_libvips(
                app,
                "image-preview",
                &input,
                &png,
                QualityProfile::Balanced,
                2,
                false,
            )?;
            image_conversion::read_integrated_image(&png)?
        }
    };
    encode_preview(image)
}

fn encode_preview(image: ::image::DynamicImage) -> Result<ImagePreview> {
    let image = image.thumbnail(image.width().min(1200), image.height().min(900));
    let mut encoded = std::io::Cursor::new(Vec::new());
    image.write_to(&mut encoded, ImageFormat::Png)?;
    if encoded.get_ref().len() > 8 * 1024 * 1024 {
        return Err(ConvertError::Message("Preview too large".into()));
    }
    Ok(ImagePreview {
        width: image.width(),
        height: image.height(),
        image: format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(encoded.into_inner())
        ),
    })
}
