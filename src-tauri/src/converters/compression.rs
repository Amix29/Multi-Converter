use super::*;

mod quantization;
#[cfg(test)]
mod tests;

pub(super) fn integrated_webp(target: &str, quality: QualityProfile) -> bool {
    cfg!(target_os = "linux") && target == "webp" && quality == QualityProfile::Lossless
}

pub(super) fn validate(source: &str, target: &str, mode: MediaMode) -> Result<()> {
    if source != target
        || !crate::registry::supports_compression(source)
        || mode != MediaMode::Convert
    {
        return Err(ConvertError::Message("La compression conserve le format d’origine. Ce format ne peut pas être compressé ici.".into()));
    }
    Ok(())
}

pub(super) fn image(
    app: &AppHandle,
    job: &ConversionJob,
    input: &Path,
    output: &Path,
    target: &str,
) -> Result<Vec<ConversionWarning>> {
    // Older packaged Linux libvips lacks webpsave --exact. The integrated
    // lossless encoder preserves RGB under transparent pixels as well as alpha.
    if integrated_webp(target, job.quality_profile) {
        ensure_integrated_memory_budget(input, "image")?;
        let (image, profile, has_exif) =
            image_conversion::read_integrated_image_with_profile(input)?;
        let warnings = image_conversion::fidelity::output_warnings(
            &image,
            target,
            profile.as_deref(),
            has_exif.is_some(),
        );
        image_conversion::fidelity::encode_with_profile(
            image,
            ::image::codecs::webp::WebPEncoder::new_lossless(File::create(output)?),
            profile,
        )?;
        return Ok(warnings);
    }
    if target == "webp" || target == "tiff" && job.quality_profile == QualityProfile::Lossless {
        convert_with_libvips(
            app,
            &job.id,
            input,
            output,
            job.quality_profile,
            job.batch_concurrency.unwrap_or(1),
            true,
        )?;
        return Ok(vec![]);
    }
    ensure_integrated_memory_budget(input, "image")?;
    let (mut image, profile, has_exif) =
        image_conversion::read_integrated_image_with_profile(input)?;
    quantization::apply(&mut image, job.quality_profile)?;
    let warnings = image_conversion::fidelity::output_warnings(
        &image,
        target,
        profile.as_deref(),
        has_exif.is_some(),
    );
    let staging = crate::private_temp::builder("mc-compress-colors-").tempdir()?;
    let normalized = staging.path().join("colors.png");
    let encoder = ::image::codecs::png::PngEncoder::new_with_quality(
        File::create(if target == "tiff" {
            &normalized
        } else {
            output
        })?,
        ::image::codecs::png::CompressionType::Best,
        ::image::codecs::png::FilterType::Adaptive,
    );
    image_conversion::fidelity::encode_with_profile(image, encoder, profile)?;
    if target == "tiff" {
        convert_with_libvips(
            app,
            &job.id,
            &normalized,
            output,
            QualityProfile::Lossless,
            job.batch_concurrency.unwrap_or(1),
            true,
        )?;
    }
    Ok(warnings)
}

pub(super) fn verify_image(input: &Path, output: &Path) -> Result<()> {
    let source = image_conversion::read_integrated_image(input)?;
    let candidate = image_conversion::read_integrated_image(output)?;
    if source.width() != candidate.width()
        || source.height() != candidate.height()
        || source.color() != candidate.color()
        || source.as_bytes() != candidate.as_bytes()
    {
        return Err(ConvertError::Message("La vérification sans perte a détecté une différence dans l’image. Aucun résultat altéré n’a été conservé.".into()));
    }
    Ok(())
}

pub(super) fn keep_smaller(
    input: &Path,
    output: &Path,
    original: &fs::Metadata,
    warnings: &mut Vec<ConversionWarning>,
) -> Result<()> {
    let current = fs::metadata(input)?;
    if current.len() != original.len() || current.modified()? != original.modified()? {
        return Err(ConvertError::Message(
            "Le fichier source a changé pendant la compression. Relancez l’opération.".into(),
        ));
    }
    if fs::metadata(output)?.len() < original.len() {
        return Ok(());
    }
    // Only the private staging file is replaced. The source is never modified.
    fs::copy(input, output)?;
    let after = fs::metadata(input)?;
    if fs::metadata(output)?.len() != original.len()
        || after.len() != original.len()
        || after.modified()? != original.modified()?
    {
        return Err(ConvertError::Message(
            "Le fichier source a changé pendant la compression. Relancez l’opération.".into(),
        ));
    }
    warnings.clear();
    warnings.push(ConversionWarning {
        code: "compression-no-gain".into(),
        message: "Aucun gain de taille : le fichier original a été conservé à l’identique.".into(),
        page_number: None,
    });
    Ok(())
}
