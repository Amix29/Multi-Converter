use super::*;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Track {
    pub(super) index: u32,
    kind: String,
    codec: String,
    language: String,
    title: String,
    channels: Option<u64>,
    cover: bool,
    #[serde(skip)]
    timecode: Option<String>,
    #[serde(skip)]
    channel_layout: String,
}

impl Track {
    pub(super) fn video(&self) -> bool {
        self.kind == "video" && !self.cover
    }
}

pub(super) fn read(probe: &Value) -> Result<Vec<Track>> {
    let streams = probe["streams"]
        .as_array()
        .filter(|streams| streams.len() <= 128)
        .ok_or_else(|| invalid("Le nombre de pistes ou leur description est invalide."))?;
    let label = |value: &Value| {
        value
            .as_str()
            .unwrap_or_default()
            .chars()
            .take(128)
            .collect()
    };
    streams
        .iter()
        .map(|stream| {
            let index = stream["index"]
                .as_u64()
                .and_then(|index| u32::try_from(index).ok())
                .ok_or_else(|| invalid("Une piste du média est invalide."))?;
            Ok(Track {
                index,
                kind: label(&stream["codec_type"]),
                codec: label(&stream["codec_name"]),
                language: label(&stream["tags"]["language"]),
                title: label(&stream["tags"]["title"]),
                channels: stream["channels"].as_u64(),
                cover: stream["disposition"]["attached_pic"].as_u64() == Some(1),
                timecode: stream["tags"]["timecode"].as_str().map(str::to_owned),
                channel_layout: label(&stream["channel_layout"]),
            })
        })
        .collect()
}

pub(super) struct Tracks {
    pub args: Vec<String>,
    pub audio_count: usize,
    pub subtitle_count: usize,
    pub warnings: Vec<ConversionWarning>,
}

pub(super) fn plan(settings: &VideoSettings, target: &str, streams: &[Track]) -> Result<Tracks> {
    let mut args = Vec::new();
    let mut warnings = Vec::new();
    let audio: Vec<_> = streams
        .iter()
        .filter(|track| track.kind == "audio")
        .collect();
    let selected = select_audio(settings, &audio)?;
    for track in &selected {
        args.extend(["-map".into(), format!("0:{}", track.index)]);
    }
    if !selected.is_empty() {
        let encoder = match settings.audio.as_str() {
            "copy"
                if selected
                    .iter()
                    .all(|track| copy_audio(target, &track.codec)) =>
            {
                "copy"
            }
            "copy" => {
                return Err(invalid(
                    "Une piste audio sélectionnée ne peut pas être copiée dans ce conteneur.",
                ));
            }
            "encode" if target == "webm" => "libopus",
            "encode" => "aac",
            _ => return Err(invalid("Mode audio invalide.")),
        };
        args.extend(owned_args(&["-c:a", encoder]));
        if encoder != "copy" {
            if !matches!(settings.audio_kbps, 96 | 128 | 160 | 192 | 256 | 320) {
                return Err(invalid("Débit audio invalide."));
            }
            args.extend(["-b:a".into(), format!("{}k", settings.audio_kbps)]);
        }
        if encoder == "libopus" {
            for (index, track) in selected.iter().enumerate() {
                if track.channel_layout == "5.1(side)" {
                    // The Opus surround mapping names its surround pair BL/BR.
                    args.extend([
                        format!("-filter:a:{index}"),
                        "channelmap=map=FL-FL|FR-FR|FC-FC|LFE-LFE|SL-BL|SR-BR:channel_layout=5.1"
                            .into(),
                    ]);
                }
            }
        }
    }
    let subtitles: Vec<_> = streams
        .iter()
        .filter(|track| track.kind == "subtitle")
        .collect();
    if settings.subtitles && !subtitles.is_empty() {
        if target != "mkv"
            && subtitles.iter().any(|track| {
                !matches!(
                    track.codec.as_str(),
                    "subrip" | "webvtt" | "ass" | "ssa" | "mov_text" | "text"
                )
            })
        {
            return Err(invalid(
                "Ce conteneur ne peut pas conserver les sous-titres image. Choisissez MKV ou désactivez les sous-titres.",
            ));
        }
        for track in &subtitles {
            args.extend(["-map".into(), format!("0:{}", track.index)]);
        }
        let codec = match target {
            "mkv" if subtitles.iter().any(|track| track.codec == "mov_text") => "srt",
            "mkv" => "copy",
            "webm" => "webvtt",
            _ => "mov_text",
        };
        if codec == "srt"
            && subtitles.iter().any(|track| {
                !matches!(
                    track.codec.as_str(),
                    "subrip" | "webvtt" | "ass" | "ssa" | "mov_text" | "text"
                )
            })
        {
            return Err(invalid(
                "Ce mélange de sous-titres ne peut pas être conservé dans ce conteneur.",
            ));
        }
        args.extend(owned_args(&["-c:s", codec]));
    }
    if selected.len() != audio.len()
        || (!settings.subtitles && !subtitles.is_empty())
        || streams.iter().any(|track| {
            track.cover
                || matches!(track.kind.as_str(), "attachment")
                || track.kind == "data" && track.codec != "tmcd"
        })
        || streams.iter().filter(|track| track.video()).count() > 1
    {
        warnings.push(warning("advanced-track-selection", "La sortie utilise la vidéo principale et les pistes audio et sous-titres sélectionnés. Les autres flux sont exclus."));
    }
    // Clear inherited metadata at the global and per-stream levels separately.
    args.extend(owned_args(&[
        "-map_metadata",
        if settings.metadata { "0" } else { "-1" },
        "-map_chapters",
        if settings.chapters { "0" } else { "-1" },
    ]));
    if !settings.metadata {
        args.extend(owned_args(&["-map_metadata:s", "-1"]));
    }
    if matches!(target, "mp4" | "mov") {
        args.extend(owned_args(&[
            "-write_tmcd",
            if settings.timecode { "1" } else { "0" },
        ]));
    } else if settings.timecode {
        return Err(invalid("La piste de timecode est réservée à MP4 et MOV."));
    }
    if settings.timecode {
        if let Some(timecode) = streams
            .iter()
            .find(|track| track.video())
            .and_then(|track| track.timecode.as_deref())
        {
            let valid = timecode.len() == 11
                && timecode.bytes().enumerate().all(|(index, ch)| match index {
                    2 | 5 => ch == b':',
                    8 => matches!(ch, b':' | b';'),
                    _ => ch.is_ascii_digit(),
                });
            if !valid {
                return Err(invalid("Le timecode source n’est pas reconnu."));
            }
            if let Some(fps) = encoding::rational(&settings.frame_rate) {
                let frames = timecode[9..].parse::<u32>().expect("validated digits");
                let drop_frame = timecode.as_bytes()[8] == b';';
                let drop_count = match settings.frame_rate.as_str() {
                    "30000/1001" => 2,
                    "60000/1001" => 4,
                    _ => 0,
                };
                let minute = timecode[3..5].parse::<u32>().expect("validated digits");
                if f64::from(frames) >= fps.round()
                    || drop_frame
                        && (drop_count == 0
                            || minute % 10 != 0 && &timecode[6..8] == "00" && frames < drop_count)
                {
                    return Err(invalid(
                        "La cadence choisie est incompatible avec le timecode source. Conservez la cadence d’origine ou désactivez le timecode.",
                    ));
                }
            }
            args.extend(owned_args(&["-timecode", timecode]));
        }
    } else {
        args.extend(owned_args(&[
            "-metadata",
            "timecode=",
            "-metadata:s:v:0",
            "timecode=",
        ]));
    }
    Ok(Tracks {
        args,
        audio_count: selected.len(),
        subtitle_count: if settings.subtitles {
            subtitles.len()
        } else {
            0
        },
        warnings,
    })
}

fn select_audio<'a>(settings: &VideoSettings, audio: &[&'a Track]) -> Result<Vec<&'a Track>> {
    if !matches!(settings.audio.as_str(), "none" | "encode" | "copy")
        || !valid_language(&settings.language)
    {
        return Err(invalid("La sélection audio est invalide."));
    }
    if settings.audio == "none" {
        return Ok(Vec::new());
    }
    if let Some(indices) = &settings.tracks {
        if indices.len() > 128 || !settings.language.is_empty() {
            return Err(invalid("Les indices de pistes sont invalides."));
        }
        let mut seen = HashSet::new();
        let mut selected = Vec::new();
        for index in indices {
            let track = audio
                .iter()
                .find(|track| track.index == *index && seen.insert(*index))
                .ok_or_else(|| invalid("Une piste sélectionnée est absente ou répétée."))?;
            selected.push(*track);
        }
        return Ok(selected);
    }
    let language = &settings.language;
    let selected: Vec<_> = audio
        .iter()
        .copied()
        .filter(|track| language.is_empty() || track.language.eq_ignore_ascii_case(language))
        .collect();
    if !audio.is_empty() && selected.is_empty() {
        return Err(invalid(
            "Aucune piste audio ne correspond à la langue choisie.",
        ));
    }
    Ok(selected)
}

fn valid_language(language: &str) -> bool {
    language.is_empty()
        || language.len() <= 128
            && language.split('-').enumerate().all(|(index, part)| {
                !part.is_empty()
                    && part.len() <= 8
                    && part.bytes().all(|byte| {
                        byte.is_ascii_alphabetic() || index > 0 && byte.is_ascii_digit()
                    })
            })
}

fn copy_audio(target: &str, codec: &str) -> bool {
    match target {
        "webm" => matches!(codec, "opus" | "vorbis"),
        "mp4" => matches!(codec, "aac" | "mp3" | "ac3" | "eac3" | "alac" | "opus"),
        "mov" => codec.starts_with("pcm_") || matches!(codec, "aac" | "mp3" | "ac3" | "alac"),
        "mkv" => {
            matches!(
                codec,
                "aac"
                    | "mp3"
                    | "ac3"
                    | "eac3"
                    | "opus"
                    | "vorbis"
                    | "flac"
                    | "alac"
                    | "dts"
                    | "truehd"
            ) || codec.starts_with("pcm_")
        }
        _ => false,
    }
}

pub(super) struct ExpectedOutput {
    pub codec: &'static str,
    pub pixel_format: &'static str,
    pub audio: usize,
    pub subtitles: usize,
}

impl ExpectedOutput {
    pub(super) fn verify(&self, probe: &Value) -> Result<()> {
        let tracks = read(probe)?;
        let streams = probe["streams"].as_array().expect("verified by read");
        let matches_video = tracks.iter().zip(streams).any(|(track, stream)| {
            track.video()
                && track.codec == self.codec
                && stream["pix_fmt"].as_str() == Some(self.pixel_format)
        });
        if !matches_video
            || tracks.iter().filter(|track| track.kind == "audio").count() != self.audio
            || tracks
                .iter()
                .filter(|track| track.kind == "subtitle")
                .count()
                != self.subtitles
        {
            return Err(invalid(
                "La sortie ne respecte pas le codec, les pixels ou les pistes demandés.",
            ));
        }
        Ok(())
    }
}
