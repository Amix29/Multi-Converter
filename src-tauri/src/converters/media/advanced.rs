use super::*;
use serde_json::Value;

mod encoding;
#[cfg(test)]
mod tests;
mod tracks;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct VideoSettings {
    codec: String,
    profile: String,
    level: String,
    speed: String,
    rate: String,
    value: u32,
    height: u32,
    frame_rate: String,
    color: String,
    audio: String,
    audio_kbps: u32,
    language: String,
    tracks: Option<Vec<u32>>,
    subtitles: bool,
    metadata: bool,
    chapters: bool,
    timecode: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    width: u64,
    height: u64,
    hdr: bool,
    vp9_high_depth: bool,
    duration_seconds: Option<f64>,
    pixel_format: String,
    tracks: Vec<tracks::Track>,
}

pub(in crate::converters) fn video_info(
    probe: &Value,
    app: Option<&AppHandle>,
    formats: &mut lossless::EncoderFormats,
) -> Option<VideoInfo> {
    let tracks = tracks::read(probe).ok()?;
    let video = tracks.iter().find(|track| track.video())?;
    let stream = probe["streams"]
        .as_array()?
        .iter()
        .find(|stream| stream["index"].as_u64() == Some(video.index.into()))?;
    Some(VideoInfo {
        width: stream["width"].as_u64()?,
        height: stream["height"].as_u64()?,
        hdr: hdr(stream),
        vp9_high_depth: formats.vp9_high_depth(app),
        duration_seconds: duration(probe).ok(),
        pixel_format: stream["pix_fmt"].as_str().unwrap_or_default().into(),
        tracks,
    })
}

pub(in crate::converters) fn validate_job(job: &ConversionJob) -> Result<()> {
    if job.media_mode != MediaMode::Convert || job.quality_profile == QualityProfile::Lossless {
        return Err(invalid(
            "Les réglages vidéo personnalisés exigent un réencodage.",
        ));
    }
    Ok(())
}

pub(in crate::converters) fn convert(
    app: &AppHandle,
    job: &ConversionJob,
    input: &Path,
    output: &Path,
    target: &str,
) -> Result<Vec<ConversionWarning>> {
    let settings = job.video_settings.as_ref().expect("advanced job");
    let probe = streams::probe(app, input)?;
    let plan = plan(settings, target, &probe)?;
    verify_engine(app, &plan)?;
    let concurrency = job.batch_concurrency.unwrap_or(1);
    let mut args = plan.args;
    if plan.cap.is_some() {
        let temp = crate::private_temp::builder("mc-encode-pass-").tempdir()?;
        let stats = temp.path().join("encode");
        let pass_args = ["-passlogfile".into(), stats.to_string_lossy().into_owned()];
        let mut first_pass = plan.video_args;
        first_pass.extend(pass_args.clone());
        first_pass.extend(owned_args(&["-pass", "1", "-f", "null"]));
        run_ffmpeg_in_range(
            app,
            &job.id,
            input,
            &temp.path().join("pass1.null"),
            &first_pass,
            FfmpegRunOptions {
                phase_label: "Analyse vidéo · 1/2",
                batch_concurrency: concurrency,
            },
            12..=52,
        )?;
        args.extend(pass_args);
        args.extend(owned_args(&["-pass", "2"]));
        run_ffmpeg_in_range(
            app,
            &job.id,
            input,
            output,
            &args,
            FfmpegRunOptions {
                phase_label: "Encodage vidéo · 2/2",
                batch_concurrency: concurrency,
            },
            52..=96,
        )?;
    } else {
        run_ffmpeg(
            app,
            &job.id,
            input,
            output,
            &args,
            FfmpegRunOptions {
                phase_label: "Encodage vidéo",
                batch_concurrency: concurrency,
            },
        )?;
    }
    verify_cap(settings, output)?;
    plan.output.verify(&streams::probe(app, output)?)?;
    if settings.codec == "ffv1" {
        lossless::verify_video_pixels(app, &job.id, input, output, plan.output.pixel_format)?;
    }
    if settings.codec == "prores"
        && settings.profile == "4444"
        && settings.height == 0
        && settings.frame_rate.is_empty()
    {
        verify_alpha(app, &job.id, input, output, &probe)?;
    }
    Ok(plan.warnings)
}

fn verify_alpha(
    app: &AppHandle,
    id: &str,
    input: &Path,
    output: &Path,
    probe: &Value,
) -> Result<()> {
    let rgba = probe["streams"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|stream| {
            stream["codec_type"] == "video"
                && stream["disposition"]["attached_pic"].as_u64() != Some(1)
        })
        .and_then(|stream| stream["pix_fmt"].as_str());
    if !matches!(
        rgba,
        Some(
            "rgba"
                | "bgra"
                | "argb"
                | "abgr"
                | "yuva444p"
                | "yuva444p10le"
                | "yuva444p12le"
                | "gbrap"
                | "gbrap10le"
                | "gbrap12le"
        )
    ) {
        return Ok(());
    }
    let temporary = crate::private_temp::builder("mc-video-alpha-").tempdir()?;
    let args = [
        "-map",
        "0:V:0",
        "-vf",
        "format=rgba,alphaextract",
        "-fps_mode",
        "passthrough",
        "-f",
        "streamhash",
        "-hash",
        "sha256",
    ];
    // The runner drains stderr, so use the streamhash muxer with a bounded on-disk digest.
    let mut previous = None;
    for (index, path) in [input, output].into_iter().enumerate() {
        let checksum = temporary.path().join(format!("{index}.sha256"));
        run_ffmpeg(
            app,
            id,
            path,
            &checksum,
            &args,
            FfmpegRunOptions {
                phase_label: "Vérification de la transparence",
                batch_concurrency: 4,
            },
        )?;
        let digest = fs::read(&checksum)?;
        if digest.is_empty()
            || previous
                .as_ref()
                .is_some_and(|expected| *expected != digest)
        {
            return verify_alpha_tolerance(app, id, input, output);
        }
        previous = Some(digest);
    }
    Ok(())
}

fn verify_alpha_tolerance(app: &AppHandle, id: &str, input: &Path, output: &Path) -> Result<()> {
    // Sample alpha independently of the color planes. Pixel depth conversion
    // and the comparison's spatial resampling can each round by one step.
    let temporary = crate::private_temp::builder("mc-video-alpha-sample-").tempdir()?;
    let mut samples = Vec::new();
    for (index, path) in [input, output].into_iter().enumerate() {
        let file = temporary.path().join(format!("{index}.gray"));
        run_ffmpeg(
            app,
            id,
            path,
            &file,
            &[
                "-map",
                "0:V:0",
                "-vf",
                "format=rgba,alphaextract,fps=2,scale=96:96",
                "-t",
                "8",
                "-f",
                "rawvideo",
            ],
            FfmpegRunOptions {
                phase_label: "Vérification de la transparence",
                batch_concurrency: 4,
            },
        )?;
        samples.push(fs::read(file)?);
    }
    if samples[0].is_empty()
        || samples[0].len() != samples[1].len()
        || samples[0]
            .iter()
            .zip(&samples[1])
            .any(|(&left, &right)| left.abs_diff(right) > 2)
    {
        return Err(invalid(
            "Le canal alpha du ProRes 4444 s’écarte de la source.",
        ));
    }
    Ok(())
}

pub(in crate::converters) fn verify_cap(settings: &VideoSettings, output: &Path) -> Result<()> {
    if settings.rate == "size" && output.metadata()?.len() > u64::from(settings.value) * 1_000_000 {
        return Err(invalid(
            "La vidéo dépasse la taille maximale. Augmentez la limite ou réduisez la définition.",
        ));
    }
    Ok(())
}

pub(in crate::converters) fn estimate(
    app: &AppHandle,
    request: &super::super::inspection::SizeRequest,
    input: &Path,
    temp: &Path,
) -> Result<u64> {
    let settings = request
        .video_settings
        .as_ref()
        .expect("advanced size request");
    let probe = streams::probe(app, input)?;
    let plan = plan(settings, &request.target_format, &probe)?;
    verify_engine(app, &plan)?;
    if request.validate_only {
        return Ok(0);
    }
    let duration = duration(&probe)?;
    if let Some(cap) = plan.cap {
        return Ok(cap * 95 / 100);
    }
    let sample = duration.min(3.0);
    let path = temp.join(format!("sample.{}", request.target_format));
    let mut args = plan.args;
    args.extend([
        "-map_chapters".into(),
        "-1".into(),
        "-t".into(),
        sample.to_string(),
    ]);
    run_ffmpeg(
        app,
        &request.id,
        input,
        &path,
        &args,
        FfmpegRunOptions {
            phase_label: "Estimation vidéo",
            batch_concurrency: 4,
        },
    )?;
    Ok((path.metadata()?.len() as f64 * duration / sample).ceil() as u64)
}

fn duration(probe: &Value) -> Result<f64> {
    probe["format"]["duration"]
        .as_str()
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|value| value.is_finite() && *value > 0.0)
        .ok_or_else(|| invalid("La durée du média est inconnue."))
}

fn hdr(stream: &Value) -> bool {
    matches!(
        stream["color_transfer"].as_str(),
        Some("smpte2084" | "arib-std-b67")
    )
}

fn invalid(message: &str) -> ConvertError {
    ConvertError::Message(message.into())
}

fn warning(code: &str, message: &str) -> ConversionWarning {
    ConversionWarning {
        code: code.into(),
        message: message.into(),
        page_number: None,
    }
}

struct Plan {
    args: Vec<String>,
    video_args: Vec<String>,
    encoder: &'static str,
    input_pixel_format: &'static str,
    cap: Option<u64>,
    warnings: Vec<ConversionWarning>,
    output: tracks::ExpectedOutput,
}

fn verify_engine(app: &AppHandle, plan: &Plan) -> Result<()> {
    let path = ffmpeg_path(app)?;
    if !lossless::EncoderFormats::default().supports(
        Some(&path),
        plan.encoder,
        plan.input_pixel_format,
    ) {
        return Err(invalid(
            "Cet encodeur ou ce format de pixels est indisponible sur cette installation.",
        ));
    }
    Ok(())
}

fn plan(settings: &VideoSettings, target: &str, probe: &Value) -> Result<Plan> {
    let streams = tracks::read(probe)?;
    let video = streams
        .iter()
        .find(|stream| stream.video())
        .ok_or_else(|| invalid("Le fichier ne contient aucune piste vidéo."))?;
    let source = probe["streams"]
        .as_array()
        .and_then(|entries| {
            entries
                .iter()
                .find(|entry| entry["index"].as_u64() == Some(video.index.into()))
        })
        .ok_or_else(|| invalid("La piste vidéo source est introuvable."))?;
    let codec = encoding::codec(settings, target, source)?;
    let tracks = tracks::plan(settings, target, &streams)?;
    let mut video_args = vec![
        "-map".into(),
        format!("0:{}", video.index),
        "-c:v".into(),
        codec.encoder.into(),
    ];
    video_args.extend(codec.args.iter().cloned());
    let cap = encoding::rate(settings, &codec, probe, tracks.audio_count, &mut video_args)?;
    let mut args = video_args.clone();
    args.extend(tracks.args);
    if matches!(target, "mp4" | "mov") {
        args.extend(owned_args(&["-movflags", "+faststart+write_colr"]));
    }
    Ok(Plan {
        args,
        video_args,
        cap,
        encoder: codec.encoder,
        input_pixel_format: codec.pixel_format,
        warnings: tracks.warnings,
        output: tracks::ExpectedOutput {
            codec: codec.probe_name,
            pixel_format: match settings.profile.as_str() {
                "4444" => "yuva444p12le",
                _ => codec.pixel_format,
            },
            audio: tracks.audio_count,
            subtitles: tracks.subtitle_count,
        },
    })
}
