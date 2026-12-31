//! Local CPU worker. A long-lived process owns all model sessions.
#[cfg(windows)]
mod responsiveness;

use anyhow::{Context, Result, bail, ensure};
use image::{
    ImageEncoder,
    codecs::png::{CompressionType, FilterType, PngEncoder},
};
use mc_ocr_ensemble::{models, pipeline::Pipeline};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, BufRead, Read, Write},
    path::{Path, PathBuf},
    time::Instant,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    schema_version: u32,
    job_id: String,
    input: PathBuf,
    output: PathBuf,
}

fn decode(input: &Path) -> Result<image::RgbImage> {
    let metadata = fs::symlink_metadata(input)?;
    ensure!(
        metadata.is_file() && metadata.len() <= 128 << 20,
        "input must be a regular image under 128 MiB"
    );
    let file = fs::File::open(input)?;
    let mut reader = image::ImageReader::new(io::BufReader::new(file)).with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(32768);
    limits.max_image_height = Some(32768);
    limits.max_alloc = Some(512 << 20);
    reader.limits(limits);
    let decoder = reader.into_decoder()?;
    let (width, height) = image::ImageDecoder::dimensions(&decoder);
    ensure!(
        width > 0 && height > 0 && u64::from(width) * u64::from(height) <= 120_000_000,
        "image exceeds pixel limit"
    );
    Ok(image::DynamicImage::from_decoder(decoder)?.into_rgb8())
}

fn predict(pipeline: &mut Pipeline, request: &Request, trace: bool) -> Result<()> {
    ensure!(
        request.schema_version == 1 && !request.job_id.is_empty() && request.job_id.len() <= 128,
        "invalid request"
    );
    ensure!(!request.output.try_exists()?, "output exists");
    #[cfg(windows)]
    let _active = responsiveness::active();
    let clock = Instant::now();
    let data = decode(&request.input)?;
    let elapsed = clock.elapsed();
    let output = pipeline.predict(&data)?;
    let text = output
        .blocks
        .iter()
        .map(|b| b.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    let mut result = json!({"schemaVersion":1,"jobId":request.job_id,"text":text,"warnings":[],
        "pages":[{"pageNumber":1,"width":data.width(),"height":data.height(),"source":"ocr",
        "coordinateSpace":"source","text":text,"blocks":output.blocks,"warnings":[]}]});
    if trace {
        let points: Vec<_> = output.lines.iter().map(|l| l.points).collect();
        result["diagnostics"] = json!({"stats":output.stats,"decode_us":elapsed.as_micros() as u64,
            "points":points,"readings":output.rows});
    }
    let bytes = serde_json::to_vec(&result)?;
    ensure!(bytes.len() <= 64 << 20, "result exceeds size limit");
    save_result(&request.output, &data, &bytes)?;
    Ok(())
}

/// Both paths belong to the supervisor. Reserve them before the first
/// write. A partial response is never acknowledged or reused.
fn save_result(output: &Path, image: &image::RgbImage, bytes: &[u8]) -> Result<()> {
    let path = output.with_extension("preview.png");
    ensure!(path != output, "invalid output path");
    let new_file = |p: &Path| fs::File::options().create_new(true).write(true).open(p);
    let mut json = new_file(output)?;
    let preview = match new_file(&path) {
        Ok(file) => file,
        Err(e) => {
            drop(json);
            let _ = fs::remove_file(output);
            return Err(e.into());
        }
    };
    let written = (|| -> Result<()> {
        let mut writer = io::BufWriter::with_capacity(64 * 1024, preview);
        PngEncoder::new_with_quality(&mut writer, CompressionType::Fast, FilterType::Sub)
            .write_image(
                image.as_raw(),
                image.width(),
                image.height(),
                image::ExtendedColorType::Rgb8,
            )?;
        writer.flush()?;
        json.write_all(bytes)?;
        json.flush()?;
        Ok(())
    })();
    if written.is_err() {
        drop(json);
        let _ = fs::remove_file(output);
        let _ = fs::remove_file(&path);
    }
    written
}
fn send(msg: Value) -> Result<()> {
    let mut stdout = io::stdout().lock();
    writeln!(stdout, "{msg}")?;
    Ok(stdout.flush()?)
}

fn read_frame(
    input: &mut impl BufRead,
    line: &mut Vec<u8>,
    notify: impl FnOnce(Value) -> Result<()>,
) -> Result<bool> {
    const LIMIT: u64 = 128 * 1024;
    line.clear();
    let n = input.by_ref().take(LIMIT + 1).read_until(b'\n', line)?;
    if n as u64 > LIMIT {
        // Never interpret the unread tail as another request. A terminal frame
        // lets the supervisor distinguish a protocol failure from a crash.
        notify(json!({"type":"failed","jobId":"","message":"oversized request"}))?;
        bail!("oversized request");
    }
    Ok(n != 0)
}

fn main() -> Result<()> {
    let mut root = None;
    let mut trace = false;
    let mut full = false;
    let mut serve = false;
    let (mut input, mut output, mut job_id) = (None, None, None);
    let mut args = std::env::args_os().skip(1);
    let mut threads = std::thread::available_parallelism()
        .map_or(2, usize::from)
        .clamp(1, 8);
    while let Some(k) = args.next() {
        match k.to_str() {
            Some("--models") => root = args.next().map(PathBuf::from),
            Some("--serve") => serve = true,
            Some("--input") => input = args.next().map(PathBuf::from),
            Some("--output") => output = args.next().map(PathBuf::from),
            Some("--job-id") => job_id = args.next().and_then(|id| id.into_string().ok()),
            Some("--full") => full = true,
            Some("--diagnostics") => trace = true,
            Some("--threads") => {
                threads = args
                    .next()
                    .context("missing thread count")?
                    .to_string_lossy()
                    .parse()?;
                ensure!((1..=16).contains(&threads), "invalid thread budget");
            }
            Some("--provider") if args.next().is_some_and(|v| v == "cpu") => (),
            _ => bail!("invalid worker option"),
        }
    }
    let single = if serve {
        ensure!(
            input.is_none() && output.is_none() && job_id.is_none(),
            "unexpected single-job fields"
        );
        None
    } else {
        Some(Request {
            schema_version: 1,
            input: input.context("missing --input")?,
            output: output.context("missing --output")?,
            job_id: job_id.context("missing --job-id")?,
        })
    };
    let root = root.context("missing --models")?.canonicalize()?;
    #[cfg(windows)]
    let startup = responsiveness::active();
    models::initialize()?;
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .build_global()?;
    let mut pipeline = Pipeline::load(&root, threads)?;
    #[cfg(windows)]
    drop(startup);
    pipeline.full = full;
    if let Some(request) = single {
        return predict(&mut pipeline, &request, trace);
    }
    send(json!({"type":"ready","schemaVersion":1}))?;
    let mut input = io::stdin().lock();
    let mut line = Vec::new();
    while read_frame(&mut input, &mut line, send)? {
        let Ok(request) = serde_json::from_slice::<Request>(&line) else {
            send(json!({"type":"failed","jobId":"","message":"invalid request"}))?;
            continue;
        };
        let response = match predict(&mut pipeline, &request, trace) {
            Ok(()) => json!({"type":"completed","jobId":request.job_id}),
            Err(e) => {
                json!({"type":"failed","jobId":request.job_id,"message":format!("{e:#}").chars().take(800).collect::<String>()})
            }
        };
        send(response)?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn oversized_request_is_bounded_and_signalled_before_exit() {
        let mut bytes = vec![b'x'; 131071];
        bytes.push(b'\n');
        bytes.extend(std::iter::repeat_n(b'y', 262144));
        bytes.extend_from_slice(b"\n{}\n");
        let mut stream = bytes.as_slice();
        let mut line = Vec::new();
        assert!(read_frame(&mut stream, &mut line, |_| panic!()).unwrap());
        assert_eq!(line.len(), 131072);
        let mut reply = None;
        assert!(
            read_frame(&mut stream, &mut line, |msg| {
                reply = Some(msg);
                Ok(())
            })
            .is_err()
        );
        assert_eq!(line.len(), 131073);
        assert!(stream.ends_with(b"\n{}\n"));
        assert_eq!(
            reply.unwrap(),
            json!({"type":"failed","jobId":"","message":"oversized request"})
        );
        assert!(!read_frame(&mut &b""[..], &mut line, |_| panic!()).unwrap());
    }

    #[test]
    fn outputs_use_original_pixels_and_never_clobber_existing_data() {
        let folder = std::env::temp_dir().join(format!(
            "mc-ensemble-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&folder).unwrap();
        let image = image::RgbImage::from_pixel(15, 9, image::Rgb([1, 35, 90]));
        let path = folder.join("result.json");
        let preview = path.with_extension("preview.png");
        fs::write(&preview, b"preserve").unwrap();
        assert!(save_result(&path, &image, b"{}").is_err());
        assert_eq!(fs::read(&preview).unwrap(), b"preserve");
        assert!(!path.exists());
        fs::remove_file(&preview).unwrap();
        save_result(&path, &image, b"{}").unwrap();
        assert_eq!(image::open(&preview).unwrap().into_rgb8(), image);
        assert!(save_result(&path, &image, b"other").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"{}");
        fs::remove_file(preview).unwrap();
        fs::remove_file(path).unwrap();
        fs::remove_dir(folder).unwrap();
    }
}
