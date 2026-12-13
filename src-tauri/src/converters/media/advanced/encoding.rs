use super::*;

pub(super) struct Codec {
    pub encoder: &'static str,
    pub probe_name: &'static str,
    pub pixel_format: &'static str,
    pub args: Vec<String>,
    max_crf: Option<u32>,
    two_pass: bool,
}

pub(super) fn codec(settings: &VideoSettings, target: &str, source: &Value) -> Result<Codec> {
    let choice = settings.codec.as_str();
    if !matches!(
        (target, choice),
        ("mp4" | "mov" | "mkv", "h264" | "hevc")
            | ("mkv" | "webm", "vp9")
            | ("mp4" | "mkv" | "webm", "av1")
            | ("mov", "prores" | "dnxhr")
            | ("mkv", "ffv1")
    ) {
        return Err(invalid(
            "Ce codec est incompatible avec le format de sortie.",
        ));
    }
    let profile = settings.profile.as_str();
    let (encoder, probe_name, pixel_format, profile_arg, max_crf, two_pass) =
        match (choice, profile) {
            ("h264", "baseline" | "main" | "high") => {
                ("libx264", "h264", "yuv420p", profile, Some(51), true)
            }
            ("h264", "high10") => ("libx264", "h264", "yuv420p10le", profile, Some(51), true),
            ("hevc", "main") => ("libx265", "hevc", "yuv420p", profile, Some(51), false),
            ("hevc", "main10") => ("libx265", "hevc", "yuv420p10le", profile, Some(51), false),
            ("vp9", "0") => ("libvpx-vp9", "vp9", "yuv420p", profile, Some(63), true),
            ("vp9", "2") => ("libvpx-vp9", "vp9", "yuv420p10le", profile, Some(63), true),
            ("av1", "main") => ("libaom-av1", "av1", "yuv420p", "0", Some(63), false),
            ("av1", "main10") => ("libaom-av1", "av1", "yuv420p10le", "0", Some(63), false),
            ("prores", "proxy" | "lt" | "standard" | "hq") => {
                ("prores_ks", "prores", "yuv422p10le", profile, None, false)
            }
            ("prores", "4444") => ("prores_ks", "prores", "yuva444p10le", profile, None, false),
            ("dnxhr", "dnxhr_lb" | "dnxhr_sq" | "dnxhr_hq") => {
                ("dnxhd", "dnxhd", "yuv422p", profile, None, false)
            }
            ("dnxhr", "dnxhr_hqx") => ("dnxhd", "dnxhd", "yuv422p10le", profile, None, false),
            ("ffv1", "source") => ("ffv1", "ffv1", archival_pixels(source)?, "", None, false),
            _ => {
                return Err(invalid(
                    "Ce profil est incompatible avec le codec sélectionné.",
                ));
            }
        };
    let mut args = owned_args(&["-pix_fmt", pixel_format]);
    if !profile_arg.is_empty() {
        args.extend(owned_args(&["-profile:v", profile_arg]));
    }
    if !settings.level.is_empty() {
        avc_level(settings, source)?;
        args.extend(owned_args(&["-level:v", &settings.level]));
    }
    if choice == "hevc" && target != "mkv" {
        args.extend(owned_args(&["-tag:v", "hvc1"]));
    }
    if choice == "prores" && profile == "4444" {
        args.extend(owned_args(&["-alpha_bits", "16"]));
    }
    let (preset, cpu) = match settings.speed.as_str() {
        "" | "balanced" => ("medium", "4"),
        "fast" => ("veryfast", "6"),
        "slow" => ("slow", "2"),
        _ => return Err(invalid("Vitesse d’encodage inconnue.")),
    };
    args.extend(match choice {
        "h264" | "hevc" => owned_args(&["-preset", preset]),
        "av1" | "vp9" => owned_args(&["-cpu-used", cpu]),
        _ => Vec::new(),
    });
    geometry(settings, source, pixel_format, &mut args)?;
    if choice == "dnxhr" {
        let width = source["width"].as_u64().unwrap_or(0);
        let height = source["height"].as_u64().unwrap_or(0);
        let (output_width, output_height) = if settings.height == 0 || height == 0 {
            (width.div_ceil(2) * 2, height.div_ceil(2) * 2)
        } else {
            let scaled_height = height.min(settings.height.into()) / 2 * 2;
            // FFmpeg scale=-2 rounds the proportional width to the nearest even pixel count.
            let scaled_width = (width * scaled_height + height) / (2 * height) * 2;
            (scaled_width, scaled_height)
        };
        if output_width < 256 || output_height < 120 {
            return Err(invalid(
                "DNxHR exige une sortie d’au moins 256 × 120 pixels. Augmentez la définition.",
            ));
        }
    }
    Ok(Codec {
        encoder,
        probe_name,
        pixel_format,
        args,
        max_crf,
        two_pass,
    })
}

fn archival_pixels(source: &Value) -> Result<&'static str> {
    const PIXELS: &[&str] = &[
        "yuv420p",
        "yuv422p",
        "yuv444p",
        "yuv420p10le",
        "yuv422p10le",
        "yuv444p10le",
        "bgra",
    ];
    PIXELS
        .iter()
        .copied()
        .find(|mode| source["pix_fmt"].as_str() == Some(mode))
        .ok_or_else(|| {
            invalid("FFV1 exige un format de pixels source compatible pour conserver les pixels.")
        })
}

fn geometry(
    settings: &VideoSettings,
    source: &Value,
    pixel: &str,
    args: &mut Vec<String>,
) -> Result<()> {
    if settings.codec == "ffv1"
        && (settings.height != 0 || !settings.frame_rate.is_empty() || settings.color != "source")
    {
        return Err(invalid(
            "FFV1 conserve la géométrie, la cadence et la couleur de la source.",
        ));
    }
    let mut filters = Vec::new();
    let fps = settings.frame_rate.as_str();
    match fps {
        "" => args.extend(owned_args(&["-fps_mode", "passthrough"])),
        "24000/1001" | "24" | "25" | "30000/1001" | "30" | "50" | "60000/1001" | "60" => {
            // Resample against the input timeline, including the final frame's duration.
            // Output -r alone may extend the picture or lose tail frames when rounding PTS.
            filters.push(format!("fps={fps}"));
            args.extend(owned_args(&["-fps_mode", "cfr"]));
        }
        _ => return Err(invalid("Cadence vidéo inconnue.")),
    }
    match settings.height {
        0 if settings.codec != "ffv1" && pixel.starts_with("yuv42") => {
            filters.push("pad=ceil(iw/2)*2:ceil(ih/2)*2".into())
        }
        0 => {}
        360 | 480 | 540 | 720 | 1080 | 1440 | 2160 => {
            filters.push(format!("scale=-2:trunc(min(ih\\,{})/2)*2", settings.height))
        }
        _ => return Err(invalid("Définition vidéo non prise en charge.")),
    }
    match (settings.color.as_str(), hdr(source)) {
        ("" | "source" | "toneMap", false) => {}
        ("source", true) if settings.codec == "ffv1" => {}
        ("source", true)
            if matches!(settings.codec.as_str(), "hevc" | "vp9" | "av1")
                && pixel.contains("10le") =>
        {
            let transfer = source["color_transfer"].as_str().expect("HDR transfer");
            if source["color_primaries"] != "bt2020" || source["color_space"] != "bt2020nc" {
                return Err(invalid("Les couleurs HDR source ne sont pas reconnues."));
            }
            filters.push(format!(
                "setparams=color_primaries=bt2020:color_trc={transfer}:colorspace=bt2020nc"
            ));
            for (field, flag) in [
                ("color_space", "-colorspace"),
                ("color_primaries", "-color_primaries"),
                ("color_transfer", "-color_trc"),
                ("color_range", "-color_range"),
            ] {
                if let Some(value) = source[field]
                    .as_str()
                    .filter(|value| !matches!(*value, "unknown" | "reserved"))
                {
                    args.extend(owned_args(&[flag, value]));
                }
            }
        }
        ("toneMap", true) => {
            filters.push("zscale=transfer=linear:npl=100,format=gbrpf32le,tonemap=mobius,zscale=primaries=bt709:transfer=bt709:matrix=bt709:range=limited,setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709".into());
            args.extend(owned_args(&[
                "-colorspace",
                "bt709",
                "-color_primaries",
                "bt709",
                "-color_trc",
                "bt709",
                "-color_range",
                "tv",
            ]));
        }
        _ => {
            return Err(invalid(
                "Choisissez une sortie HDR 10 bits compatible ou convertissez les couleurs en SDR.",
            ));
        }
    }
    if !filters.is_empty() {
        args.extend(["-vf".into(), filters.join(",")]);
    }
    Ok(())
}

pub(super) fn rational(value: &str) -> Option<f64> {
    let (left, right) = value.split_once('/').unwrap_or((value, "1"));
    let rate = left.parse::<f64>().ok()? / right.parse::<f64>().ok()?;
    (rate.is_finite() && rate > 0.0).then_some(rate)
}

fn avc_level(settings: &VideoSettings, source: &Value) -> Result<()> {
    let (frames, second, base_kbps) = match (settings.codec.as_str(), settings.level.as_str()) {
        ("h264", "3.0") => (1620, 40_500, "10000"),
        ("h264", "3.1") => (3600, 108_000, "14000"),
        ("h264", "4.0") => (8192, 245_760, "20000"),
        ("h264", "4.1") => (8192, 245_760, "50000"),
        ("h264", "4.2") => (8704, 522_240, "50000"),
        ("h264", "5.0") => (22080, 589_824, "135000"),
        ("h264", "5.1") => (36864, 983_040, "240000"),
        ("h264", "5.2") => (36864, 2_073_600, "240000"),
        _ => {
            return Err(invalid(
                "Ce niveau est incompatible avec le profil sélectionné.",
            ));
        }
    };
    // Size-targeted jobs derive their bitrate from duration separately.
    if settings.rate == "size"
        || (settings.rate == "bitrate" && settings.value > base_kbps.parse().unwrap_or(0))
    {
        return Err(invalid(
            "Pour ce débit, choisissez un niveau automatique ou compatible.",
        ));
    }
    let height = source["height"]
        .as_u64()
        .filter(|height| *height > 0)
        .ok_or_else(|| invalid("Définition source inconnue."))?;
    let width = source["width"].as_u64().unwrap_or(0);
    let scaled = if settings.height == 0 {
        height
    } else {
        height.min(settings.height.into())
    };
    let blocks = width
        .saturating_mul(scaled)
        .div_ceil(height)
        .div_ceil(16)
        .saturating_mul(scaled.div_ceil(16));
    let rate = rational(&settings.frame_rate)
        .or_else(|| source["r_frame_rate"].as_str().and_then(rational));
    if blocks == 0
        || blocks > frames
        || rate.is_none_or(|fps| blocks as f64 * fps > f64::from(second))
    {
        return Err(invalid(
            "Le niveau H.264 est trop bas pour la définition ou la cadence choisie.",
        ));
    }
    Ok(())
}

// Decimal MB, with eight percent reserved for muxing and encoder overhead.
// Keep the inverse calculation in videoSizeLimit.ts in sync.
const USABLE_KILOBITS_PER_MB: f64 = 7_360.0;
const MIN_VIDEO_KBPS: u64 = 100;

fn size_bitrate(mb: u32, seconds: f64, audio_count: usize, audio_kbps: u32) -> Result<u64> {
    let reserved = audio_count as u64 * u64::from(audio_kbps);
    let minimum = (seconds * (MIN_VIDEO_KBPS + reserved) as f64 / USABLE_KILOBITS_PER_MB)
        .ceil()
        .max(1.0) as u64;
    if u64::from(mb) < minimum {
        return Err(invalid(&format!(
            "La taille maximale est incompatible avec la durée et les pistes audio. Minimum : {minimum} Mo."
        )));
    }
    let budget = (f64::from(mb) * USABLE_KILOBITS_PER_MB / seconds) as u64;
    Ok(budget
        .saturating_sub(reserved)
        .clamp(MIN_VIDEO_KBPS, 200_000))
}

pub(super) fn rate(
    settings: &VideoSettings,
    codec: &Codec,
    probe: &Value,
    audio_count: usize,
    args: &mut Vec<String>,
) -> Result<Option<u64>> {
    match (settings.rate.as_str(), codec.max_crf) {
        ("" | "intrinsic", None) => Ok(None),
        ("quality", Some(max)) if (1..=max).contains(&settings.value) => {
            args.extend(["-crf".into(), settings.value.to_string()]);
            if matches!(settings.codec.as_str(), "av1" | "vp9") {
                args.extend(owned_args(&["-b:v", "0"]));
            }
            Ok(None)
        }
        ("bitrate", Some(_)) if (100..=200_000).contains(&settings.value) => {
            args.extend(["-b:v".into(), format!("{}k", settings.value)]);
            Ok(None)
        }
        ("size", Some(_)) if codec.two_pass && (1..=100_000).contains(&settings.value) => {
            if settings.audio == "copy" && audio_count > 0 {
                return Err(invalid("La taille maximale exige un débit audio réglable."));
            }
            let cap = u64::from(settings.value) * 1_000_000;
            let bitrate = size_bitrate(
                settings.value,
                duration(probe)?,
                audio_count,
                settings.audio_kbps,
            )?;
            args.extend(["-b:v".into(), format!("{bitrate}k")]);
            Ok(Some(cap))
        }
        _ => Err(invalid(
            "Ce réglage de débit est incompatible avec le codec choisi.",
        )),
    }
}
