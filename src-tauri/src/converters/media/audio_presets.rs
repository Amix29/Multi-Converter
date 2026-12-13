use super::*;
use crate::converters::presets::invalid;
use serde_json::Value;

struct AudioPlan {
    codec: &'static str,
    args: Vec<String>,
    loudness: Option<i8>,
    sample_rate: u32,
    channels: u8,
    bits: u8,
}

pub(in crate::converters) fn validate(
    app: &AppHandle,
    input: &Path,
    target: &str,
    settings: &ExportSettings,
) -> Result<()> {
    ffmpeg_path(app)?;
    plan(&streams::probe(app, input)?, target, settings).map(|_| ())
}

fn plan(probe: &Value, target: &str, settings: &ExportSettings) -> Result<AudioPlan> {
    let ExportSettings::Audio {
        sample_rate,
        bits,
        channels,
        bitrate,
        loudness,
        metadata,
    } = *settings
    else {
        unreachable!()
    };
    let source = audio_stream(probe)?;
    let rate = source["sample_rate"]
        .as_str()
        .and_then(|value| value.parse::<u32>().ok());
    let source_channels = source["channels"].as_u64().unwrap_or(0);
    if !matches!(
        sample_rate,
        0 | 22050 | 24000 | 32000 | 44100 | 48000 | 88200 | 96000 | 192000
    ) || !matches!(channels, 0..=2)
        || !matches!(loudness, None | Some(-30..=-10))
    {
        return Err(invalid("Fréquence, canaux ou niveau sonore hors plage."));
    }
    let lossy = matches!(target, "mp3" | "m4a");
    let codec = match (target, bits) {
        ("wav", 16) => "pcm_s16le",
        ("wav", 24) => "pcm_s24le",
        ("wav", 32) => "pcm_f32le",
        ("flac", 16 | 24) => "flac",
        ("mp3", 0) => "libmp3lame",
        ("m4a", 0) => "aac",
        _ => {
            return Err(invalid(
                "Cette profondeur ne convient pas au format audio choisi.",
            ));
        }
    };
    let sample_rate = if sample_rate == 0 {
        rate.unwrap_or_default()
    } else {
        sample_rate
    };
    let channels = if channels == 0 {
        u8::try_from(source_channels).unwrap_or_default()
    } else {
        channels
    };
    if sample_rate == 0
        || channels == 0
        || channels > 8
        || target == "mp3" && channels > 2
        || target == "mp3" && !matches!(sample_rate, 22050 | 24000 | 32000 | 44100 | 48000)
        || target == "m4a"
            && !matches!(
                sample_rate,
                22050 | 24000 | 32000 | 44100 | 48000 | 88200 | 96000
            )
        || lossy && !matches!(bitrate, 64 | 96 | 128 | 160 | 192 | 256 | 320)
        || !lossy && bitrate != 0
        || loudness.is_some() && (channels > 2 || channels as u64 != source_channels)
    {
        return Err(invalid(
            "La fréquence, les canaux, le débit ou la normalisation sont incompatibles avec la source et le format.",
        ));
    }
    let mut args = owned_args(&[
        "-map",
        "0:a:0",
        "-vn",
        "-c:a",
        codec,
        "-map_metadata",
        if metadata { "0" } else { "-1" },
        "-map_chapters",
        "-1",
    ]);
    if !metadata {
        args.extend(owned_args(&["-map_metadata:s", "-1"]));
    }
    if lossy {
        args.extend(["-b:a".into(), format!("{bitrate}k")]);
    }
    if target == "flac" {
        args.extend(owned_args(&[
            "-sample_fmt",
            if bits == 16 { "s16" } else { "s32" },
        ]));
    }
    args.extend(["-ar".into(), sample_rate.to_string()]);
    if u64::from(channels) != source_channels {
        args.extend(["-ac".into(), channels.to_string()]);
    }
    Ok(AudioPlan {
        codec: match codec {
            "libmp3lame" => "mp3",
            codec => codec,
        },
        args,
        loudness,
        sample_rate,
        channels,
        bits,
    })
}

fn audio_stream(probe: &Value) -> Result<&Value> {
    probe["streams"]
        .as_array()
        .and_then(|streams| {
            streams
                .iter()
                .find(|stream| stream["codec_type"] == "audio")
        })
        .ok_or_else(|| invalid("Le fichier ne contient aucune piste audio."))
}

pub(in crate::converters) fn convert(
    app: &AppHandle,
    job: &ConversionJob,
    input: &Path,
    output: &Path,
    settings: &ExportSettings,
) -> Result<()> {
    let mut plan = plan(&streams::probe(app, input)?, &job.target_format, settings)?;
    let options = FfmpegRunOptions {
        phase_label: "Encodage audio",
        batch_concurrency: job.batch_concurrency.unwrap_or(1),
    };
    if let Some(target) = plan.loudness {
        let measured = measure_loudness(app, job, input, target)?;
        let fields = [
            "input_i",
            "input_tp",
            "input_lra",
            "input_thresh",
            "target_offset",
        ];
        let measured: Vec<_> = fields
            .iter()
            .map(|name| {
                measured[name]
                    .as_str()
                    .and_then(|v| v.parse::<f64>().ok())
                    .filter(|value| value.is_finite())
                    .ok_or_else(|| invalid("Le niveau sonore ne peut pas être mesuré."))
            })
            .collect::<Result<_>>()?;
        plan.args.extend(["-af".into(), format!(
            "loudnorm=I={target}:TP=-2:LRA=11:measured_I={}:measured_TP={}:measured_LRA={}:measured_thresh={}:offset={}:linear=true",
            measured[0], measured[1], measured[2], measured[3], measured[4])]);
    }
    run_ffmpeg(app, &job.id, input, output, &plan.args, options)?;
    let probe = streams::probe(app, output)?;
    let audio = audio_stream(&probe)?;
    if audio["codec_name"] != plan.codec
        || audio["channels"] != plan.channels
        || audio["sample_rate"].as_str() != Some(&plan.sample_rate.to_string())
        || plan.bits != 0
            && audio["bits_per_raw_sample"]
                .as_str()
                .and_then(|value| value.parse::<u64>().ok())
                .filter(|bits| *bits != 0)
                .or_else(|| audio["bits_per_sample"].as_u64())
                != Some(u64::from(plan.bits))
    {
        return Err(invalid(
            "La piste encodée ne respecte pas les paramètres choisis.",
        ));
    }
    if let Some(target) = plan.loudness {
        let measured = measure_loudness(app, job, output, target)?;
        let value = |key| {
            measured[key]
                .as_str()
                .and_then(|value| value.parse::<f64>().ok())
        };
        if !value("input_i").is_some_and(|level| (level - f64::from(target)).abs() <= 0.8)
            || !value("input_tp").is_some_and(|peak| peak <= -1.0)
        {
            return Err(invalid(
                "Le niveau ou les crêtes du fichier final ne respectent pas la cible.",
            ));
        }
    }
    Ok(())
}

fn measure_loudness(
    app: &AppHandle,
    job: &ConversionJob,
    input: &Path,
    target: i8,
) -> Result<Value> {
    let filter = format!("loudnorm=I={target}:TP=-2:LRA=11:print_format=json");
    let args = ["-map", "0:a:0", "-vn", "-af", &filter, "-f", "null"];
    let log = runner::run_ffmpeg_with_log(
        app,
        &job.id,
        input,
        Path::new("-"),
        &args,
        FfmpegRunOptions {
            phase_label: "Mesure du niveau sonore",
            batch_concurrency: job.batch_concurrency.unwrap_or(1),
        },
        8..=12,
    )?;
    let start = log
        .rfind('{')
        .ok_or_else(|| invalid("Mesure du niveau sonore absente."))?;
    let end = log[start..]
        .find('}')
        .ok_or_else(|| invalid("Mesure du niveau sonore incomplète."))?;
    Ok(serde_json::from_str(&log[start..=start + end])?)
}
