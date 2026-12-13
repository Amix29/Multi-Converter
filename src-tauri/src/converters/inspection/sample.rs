use super::*;

pub(super) fn duration(app: &AppHandle, input: &Path) -> Result<f64> {
    let probe = engines::resolve_tool(Some(app), "ffprobe")
        .ok_or_else(|| ConvertError::Message("ffprobe unavailable".into()))?;
    let result = run_command_bounded(
        Command::new(probe)
            .args([
                "-v",
                "error",
                "-protocol_whitelist",
                media::INPUT_PROTOCOLS,
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
            ])
            .arg(input),
        Duration::from_secs(5),
    )
    .map_err(|_| ConvertError::Message("Duration unavailable".into()))?;
    parse_duration(&String::from_utf8_lossy(&result.stdout))
        .filter(|_| result.status.success())
        .ok_or_else(|| ConvertError::Message("Invalid media duration".into()))
}

pub(super) fn parse_duration(text: &str) -> Option<f64> {
    text.trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v > 0.0 && *v < 31_536_000.0)
}

pub(super) fn measure(
    app: &AppHandle,
    request: &SizeRequest,
    input: &Path,
    temp: &Path,
    duration: f64,
) -> Result<u64> {
    let target = get_format_by_id(&request.target_format)
        .ok_or_else(|| ConvertError::Message("Unsupported media target".into()))?;
    let video = target.category_id == "video";
    // Keep the same primary streams, codec parameters, GPU fallback and preset
    // as production. Only the sampled time interval differs.
    media::source_warnings(app, input, video)?;
    let variants = if request.media_mode == MediaMode::Copy {
        let probe = media::streams::probe(app, input)?;
        vec![media::remux::copy_arguments(&probe, target.id)?]
    } else if request.quality_profile == QualityProfile::Lossless {
        vec![media::lossless::prepare(app, input, target.id)?]
    } else if video {
        let mut variants = media::gpu_video_args(app, target.id);
        variants.push(media::cpu_video_args(target.id)?);
        variants
            .into_iter()
            .map(|args| quality::video_arguments(args, request.quality_profile))
            .collect::<Result<Vec<_>>>()?
    } else {
        vec![media::compression_arguments(
            target.id,
            quality::audio_arguments(
                media::owned_args(&media::audio_args(target.id)?),
                target.id,
                request.quality_profile,
            )?,
            request.operation,
            request.quality_profile,
        )]
    };
    let output = temp.join(format!("sample.{}", target.extension));
    let seconds = duration.min(3.0);
    for args in variants {
        check_cancelled(&request.id)?;
        let mut command = Command::new(media::ffmpeg_path(app)?);
        command
            .args([
                "-y",
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                media::INPUT_PROTOCOLS,
            ])
            .args([
                "-ss",
                &(duration * 0.3)
                    .min((duration - seconds).max(0.0))
                    .to_string(),
            ])
            .arg("-i")
            .arg(input)
            .args(args)
            .args([
                "-t",
                &seconds.to_string(),
                "-threads",
                "2",
                "-fs",
                "67108864",
            ])
            .arg(&output);
        if run_external_command_with_progress(
            &mut command,
            "FFmpeg estimate",
            Duration::from_secs(12),
            ExternalCommandProgress {
                app,
                job_id: &request.id,
                phase: "Size estimate",
                start: 0,
                max: 100,
            },
        )
        .is_ok()
        {
            let bytes = output.metadata()?.len();
            if bytes == 0 || bytes >= 64 * 1024 * 1024 {
                break;
            }
            // Container headers and content variation are why this remains an
            // estimate even for clips shorter than the sampling interval.
            return extrapolate(bytes, seconds, duration)
                .ok_or_else(|| ConvertError::Message("Invalid size estimate".into()));
        }
    }
    Err(ConvertError::Message("Size estimate unavailable".into()))
}

pub(super) fn extrapolate(bytes: u64, sample_seconds: f64, duration: f64) -> Option<u64> {
    let value = bytes as f64 * duration / sample_seconds;
    (bytes > 0
        && sample_seconds > 0.0
        && duration >= sample_seconds
        && value.is_finite()
        && value > 0.0
        && value < u64::MAX as f64)
        .then_some(value.round() as u64)
}
