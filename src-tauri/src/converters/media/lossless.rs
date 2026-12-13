use super::*;
use serde_json::Value;
use std::collections::HashMap;

#[cfg(test)]
mod tests;

pub(in crate::converters) fn supported(target: &str) -> bool {
    matches!(
        target,
        "m4a" | "ogg" | "mp4" | "mkv" | "mov" | "avi" | "webm" | "mts"
    )
}

#[derive(Default)]
pub(crate) struct EncoderFormats {
    listed: HashMap<String, Vec<String>>,
    vp9_high_depth: Option<bool>,
}

// Some builds expose dynamic encoder capabilities without listing pixels
// in the help text. Never infer support from the encoder name alone.
fn listed_formats(output: &[u8]) -> Vec<String> {
    String::from_utf8_lossy(output)
        .lines()
        .find_map(|line| line.trim().strip_prefix("Supported pixel formats:"))
        .into_iter()
        .flat_map(str::split_whitespace)
        .map(str::to_owned)
        .collect()
}

fn probe_vp9(ffmpeg: &Path, pixels: &str) -> bool {
    // Pixel names originate from media metadata. Never interpolate unchecked
    // filter expressions and forbid FFmpeg's automatic pixel substitutions.
    if pixels.is_empty()
        || pixels.len() > 32
        || !pixels
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_')
    {
        return false;
    }
    let mut command = Command::new(ffmpeg);
    command.args([
        "-v",
        "error",
        "-nostdin",
        "-f",
        "lavfi",
        "-i",
        &format!("color=s=64x64:d=0.1,format={pixels}"),
        "-frames:v",
        "1",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        &format!("+{pixels}"),
        "-threads",
        "1",
        "-f",
        "null",
        "-",
    ]);
    run_command_bounded(&mut command, Duration::from_secs(5))
        .is_ok_and(|output| output.status.success())
}

impl EncoderFormats {
    pub(super) fn supports(&mut self, ffmpeg: Option<&Path>, encoder: &str, pixels: &str) -> bool {
        let Some(ffmpeg) = ffmpeg else {
            return false;
        };
        let formats = self.listed.entry(encoder.to_owned()).or_insert_with(|| {
            let mut command = Command::new(ffmpeg);
            command.args(["-hide_banner", "-h", &format!("encoder={encoder}")]);
            let Ok(result) = run_command_bounded(&mut command, Duration::from_secs(5)) else {
                return Vec::new();
            };
            if !result.status.success() {
                return Vec::new();
            }
            let formats = listed_formats(&result.stdout);
            if formats.is_empty() {
                listed_formats(&result.stderr)
            } else {
                formats
            }
        });
        if formats.iter().any(|format| format == pixels) {
            return true;
        }
        if encoder == "libvpx-vp9" && probe_vp9(ffmpeg, pixels) {
            formats.push(pixels.to_owned());
            return true;
        }
        false
    }

    pub(in crate::converters) fn vp9_high_depth(&mut self, app: Option<&AppHandle>) -> bool {
        if let Some(supported) = self.vp9_high_depth {
            return supported;
        }
        let path = engines::resolve_tool(app, "ffmpeg");
        let supported = self.supports(path.as_deref(), "libvpx-vp9", "yuv420p10le");
        self.vp9_high_depth = Some(supported);
        supported
    }

    pub(in crate::converters) fn targets(
        &mut self,
        app: Option<&AppHandle>,
        probe: &Value,
        targets: &[crate::registry::TargetFormat],
    ) -> Vec<String> {
        let candidates = targets.iter().filter(|target| {
            target.engine_available && target.engine == "ffmpeg" && supported(&target.format)
        });
        if candidates.clone().next().is_none() {
            return Vec::new();
        }
        let ffmpeg = engines::resolve_tool(app, "ffmpeg");
        candidates
            .filter(|target| {
                streams::inspect(probe, target.category_id == "video").is_ok()
                    && self
                        .checked_arguments(probe, &target.format, ffmpeg.as_deref())
                        .is_ok()
            })
            .map(|target| target.format.clone())
            .collect()
    }

    fn checked_arguments(
        &mut self,
        probe: &Value,
        target: &str,
        ffmpeg: Option<&Path>,
    ) -> Result<Vec<String>> {
        let args = arguments(probe, target)?;
        if let Some(encoder) = args
            .windows(2)
            .find(|pair| pair[0] == "-codec:v")
            .map(|pair| pair[1].as_str())
        {
            let pixels = primary_pixel_format(probe).ok_or_else(unavailable)?;
            if !self.supports(ffmpeg, encoder, pixels) {
                return Err(unavailable());
            }
        }
        Ok(args)
    }
}

pub(in crate::converters) fn unavailable() -> ConvertError {
    ConvertError::Message("Le mode Sans perte ne peut pas préserver ce média dans le format choisi. Choisissez un autre format ou un autre profil de qualité.".into())
}

pub(in crate::converters) fn prepare(
    app: &AppHandle,
    input: &Path,
    target: &str,
) -> Result<Vec<String>> {
    // The normal GIF path changes frame cadence. Never label that path lossless.
    if input
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("gif"))
    {
        return Err(unavailable());
    }
    let probe = streams::probe(app, input)?;
    let ffmpeg = engines::resolve_tool(Some(app), "ffmpeg");
    EncoderFormats::default().checked_arguments(&probe, target, ffmpeg.as_deref())
}

fn primary_pixel_format(probe: &Value) -> Option<&str> {
    probe["streams"].as_array()?.iter().find(|stream| {
        stream["codec_type"] == "video" && stream["disposition"]["attached_pic"].as_u64() != Some(1)
    })?["pix_fmt"]
        .as_str()
}

pub(in crate::converters) fn arguments(probe: &Value, target: &str) -> Result<Vec<String>> {
    if !supported(target) {
        return Err(unavailable());
    }
    // TS cannot transport gapless trimming metadata from other containers.
    if target == "mts" && probe["format"]["format_name"] != "mpegts" {
        return Err(unavailable());
    }
    let streams = probe["streams"].as_array().ok_or_else(unavailable)?;
    let audio = streams
        .iter()
        .find(|stream| stream["codec_type"] == "audio");
    let mut args = if matches!(target, "m4a" | "ogg") {
        owned_args(&["-map", "0:a:0", "-vn", "-sn", "-dn"])
    } else {
        let video = streams
            .iter()
            .find(|stream| {
                stream["codec_type"] == "video"
                    && stream["disposition"]["attached_pic"].as_u64() != Some(1)
            })
            .ok_or_else(unavailable)?;
        let pixels = video["pix_fmt"].as_str().ok_or_else(unavailable)?;
        let mut args = streams::primary_video_arguments();
        match target {
            "mkv" | "avi" => args.extend(owned_args(&[
                "-codec:v",
                "ffv1",
                "-level",
                "3",
                "-slicecrc",
                "1",
            ])),
            "webm" => args.extend(owned_args(&[
                "-codec:v",
                "libvpx-vp9",
                "-lossless",
                "1",
                "-b:v",
                "0",
            ])),
            _ => {
                let encoder = if matches!(pixels, "rgb24" | "bgr24" | "bgr0") {
                    "libx264rgb"
                } else {
                    "libx264"
                };
                args.extend(owned_args(&[
                    "-codec:v",
                    encoder,
                    "-preset",
                    x264_preset(),
                    "-qp",
                    "0",
                ]));
            }
        }
        // '+' rejects implicit chroma/depth/alpha conversion instead of silently
        // turning a lossless codec into a lossy conversion. Keep every frame.
        args.extend(owned_args(&["-pix_fmt", "+", "-fps_mode", "passthrough"]));
        if target == "mts" {
            args.extend(owned_args(&["-f", "mpegts"]));
        }
        args
    };
    if let Some(audio) = audio {
        args.extend(audio_arguments(
            audio,
            target,
            probe["format"]["format_name"].as_str(),
        )?);
    } else if matches!(target, "m4a" | "ogg") {
        return Err(unavailable());
    }
    Ok(args)
}

fn audio_arguments(
    audio: &Value,
    target: &str,
    source_container: Option<&str>,
) -> Result<Vec<String>> {
    let codec = audio["codec_name"].as_str().unwrap_or("");
    let copy = match target {
        // MP4 can introduce a different trim when importing AAC from outside
        // the MOV family, even if the decoder and encoded packets are identical.
        "m4a" | "mp4" if codec == "aac" => {
            source_container.is_some_and(|formats| formats.split(',').any(|format| format == "mov"))
        }
        "m4a" => codec == "alac",
        "mp4" => matches!(codec, "alac" | "mp3"),
        "ogg" if codec == "opus" => source_container == Some("ogg"),
        "ogg" => matches!(codec, "vorbis" | "flac"),
        "webm" if codec == "opus" => source_container
            .is_some_and(|formats| formats.split(',').any(|format| format == "webm")),
        "webm" => codec == "vorbis",
        "mts" => matches!(codec, "aac" | "mp3" | "mp2" | "ac3" | "eac3" | "dts"),
        _ => false,
    };
    if copy {
        return Ok(owned_args(&["-codec:a", "copy"]));
    }
    let samples = audio["sample_fmt"]
        .as_str()
        .unwrap_or("")
        .trim_end_matches('p');
    if matches!(target, "mkv" | "avi" | "mov") {
        let codec = match samples {
            "u8" => "pcm_u8",
            "s16" => "pcm_s16le",
            "s32" => "pcm_s32le",
            "s64" => "pcm_s64le",
            "flt" => "pcm_f32le",
            "dbl" => "pcm_f64le",
            _ => return Err(unavailable()),
        };
        return Ok(owned_args(&["-codec:a", codec]));
    }
    if !matches!(target, "m4a" | "mp4" | "ogg") {
        return Err(unavailable());
    }
    let bits = audio["bits_per_raw_sample"]
        .as_str()
        .and_then(|v| v.parse::<u8>().ok())
        .or_else(|| {
            audio["bits_per_sample"]
                .as_u64()
                .and_then(|v| u8::try_from(v).ok())
        })
        .unwrap_or(0);
    // ALAC/FLAC here accept integer PCM up to 24 bits. Never silently quantize
    // float or 32-bit sources to that depth; compatible encoded audio is copied above.
    if !(matches!(samples, "u8" | "s16") || samples == "s32" && (1..=24).contains(&bits)) {
        return Err(unavailable());
    }
    let codec = if target == "ogg" { "flac" } else { "alac" };
    let mut args = owned_args(&["-codec:a", codec]);
    if codec == "flac" {
        args.extend(owned_args(&["-compression_level", "12"]));
    }
    if samples == "s32" {
        args.extend(owned_args(&["-bits_per_raw_sample", "24"]));
    }
    Ok(args)
}

pub(in crate::converters) fn verify(
    app: &AppHandle,
    job: &str,
    input: &Path,
    output: &Path,
    target: &str,
) -> Result<()> {
    let probe = streams::probe(app, input)?;
    let tracks = probe["streams"].as_array().ok_or_else(unavailable)?;
    let video = !matches!(target, "m4a" | "ogg");
    let mut args = if video {
        streams::primary_video_arguments()
    } else {
        owned_args(&["-map", "0:a:0", "-vn"])
    };
    if video {
        let pixels = tracks
            .iter()
            .find(|stream| {
                stream["codec_type"] == "video"
                    && stream["disposition"]["attached_pic"].as_u64() != Some(1)
            })
            .and_then(|stream| stream["pix_fmt"].as_str())
            .ok_or_else(unavailable)?;
        args.extend(owned_args(&[
            "-codec:v",
            "rawvideo",
            "-pix_fmt",
            pixels,
            "-fps_mode",
            "passthrough",
        ]));
    }
    // Use a canonical representation with no precision reduction: full-width
    // integer PCM for integer inputs, float64 PCM for floating-point inputs.
    let floats = tracks
        .iter()
        .find(|stream| stream["codec_type"] == "audio")
        .and_then(|stream| stream["sample_fmt"].as_str())
        .is_some_and(|format| format.starts_with("flt") || format.starts_with("dbl"));
    args.extend(owned_args(&[
        "-codec:a",
        if floats { "pcm_f64le" } else { "pcm_s64le" },
        "-f",
        "streamhash",
        "-hash",
        "sha256",
    ]));
    compare_hashes(app, job, input, output, &args)
}

pub(super) fn verify_video_pixels(
    app: &AppHandle,
    job: &str,
    input: &Path,
    output: &Path,
    pixel_format: &str,
) -> Result<()> {
    let args = owned_args(&[
        "-map",
        "0:V:0",
        "-c:v",
        "rawvideo",
        "-threads:v",
        "1",
        "-pix_fmt",
        pixel_format,
        "-fps_mode",
        "passthrough",
        "-f",
        "streamhash",
        "-hash",
        "sha256",
    ]);
    compare_hashes(app, job, input, output, &args)
}

fn compare_hashes(
    app: &AppHandle,
    job: &str,
    input: &Path,
    output: &Path,
    args: &[String],
) -> Result<()> {
    let hash_root = crate::private_temp::builder("mc-lossless-check-").tempdir()?;
    let mut hashes = Vec::new();
    for path in [input, output] {
        let hash_path = hash_root.path().join(format!("{}.sha256", hashes.len()));
        let mut command = Command::new(ffmpeg_path(app)?);
        command
            .args([
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                INPUT_PROTOCOLS,
                "-i",
            ])
            .arg(path)
            .args(args)
            .arg(&hash_path);
        run_external_command_with_progress(
            &mut command,
            "FFmpeg lossless verification",
            Duration::from_secs(3600),
            ExternalCommandProgress {
                app,
                job_id: job,
                phase: "Vérification sans perte",
                start: 95,
                max: 99,
            },
        )?;
        if fs::metadata(&hash_path)?.len() > 4096 {
            return Err(unavailable());
        }
        hashes.push(fs::read(hash_path)?);
    }
    if hashes[0].is_empty() || hashes[0] != hashes[1] {
        return Err(ConvertError::Message("La vérification sans perte a détecté une différence dans l’image ou le son. Aucun résultat altéré n’a été conservé. Choisissez un autre format.".into()));
    }
    Ok(())
}
