//! Trusted model files. Verify the exact bytes used to construct the sessions.
//! No ORT model download, package manager or external data files at runtime.
use anyhow::{Context, Result, ensure};
use ort::{logging::LogLevel, session::Session};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, io::Read, path::Path, sync::LazyLock};

#[derive(Deserialize)]
pub(crate) struct Pin {
    bytes: u64,
    sha256: String,
}
static WEIGHTS: LazyLock<BTreeMap<String, Pin>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../weights.json")).expect("compiled weight manifest")
});

pub(crate) fn checked(path: &Path, pin: &Pin) -> Result<Vec<u8>> {
    let m = fs::symlink_metadata(path).context("missing OCR resource")?;
    ensure!(
        m.is_file() && m.len() == pin.bytes && pin.bytes <= 128 << 20,
        "unexpected resource type or length"
    );
    let file = fs::File::open(path)?;
    let mut bytes = Vec::with_capacity(pin.bytes as usize);
    file.take(pin.bytes + 1).read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() as u64 == pin.bytes && format!("{:x}", Sha256::digest(&bytes)) == pin.sha256,
        "OCR resource digest mismatch"
    );
    Ok(bytes)
}
pub(crate) fn weight(root: &Path, key: &str) -> Result<Vec<u8>> {
    let pin = WEIGHTS.get(key).context("unregistered model resource")?;
    checked(&root.join(key), pin).with_context(|| format!("invalid {key}"))
}

pub fn initialize() -> Result<()> {
    #[cfg(target_os = "windows")]
    let (name, bytes, sha256) = (
        "onnxruntime.dll",
        16783672,
        "efa14dc0f3e8d6e4fc7ce0b9b5aa70d6e27deec908af05c1fa9a37270f57460b",
    );
    #[cfg(target_os = "linux")]
    let (name, bytes, sha256) = (
        "libonnxruntime.so.1.26.0",
        23031768,
        "50775d390eb55e7abd9f6d734da103a04f0e5342ef0a76b1c6ec795544439295",
    );
    #[cfg(target_os = "macos")]
    let (name, bytes, sha256) = (
        "libonnxruntime.1.26.0.dylib",
        28800472,
        "9cbb14fc45cee0124aee3d94591b7ac618ee7c83752787eff1ebf3edbdf5a102",
    );
    let dll = std::env::current_exe()?.with_file_name(name);
    checked(
        &dll,
        &Pin {
            bytes,
            sha256: sha256.into(),
        },
    )?;
    ort::init_from(dll)?
        .with_name("mc-ocr-cpu")
        .with_telemetry(false)
        .commit();
    Ok(())
}

pub fn session(root: &Path, name: &str, threads: usize) -> Result<Session> {
    let bytes = weight(root, &format!("{name}.onnx"))?;
    // Keep sessions hot without retaining one peak-sized arena per language.
    let mut builder = Session::builder()?
        .with_execution_providers([ort::ep::CPU::default().with_arena_allocator(false).build()])
        .map_err(|e| anyhow::anyhow!("{e}"))?
        .with_memory_pattern(false)
        .map_err(|e| anyhow::anyhow!("{e}"))?
        .with_intra_threads(threads)
        .map_err(|e| anyhow::anyhow!("{e}"))?
        .with_inter_threads(1)
        .map_err(|e| anyhow::anyhow!("{e}"))?
        .with_intra_op_spinning(false)
        .map_err(|e| anyhow::anyhow!("{e}"))?
        .with_log_level(LogLevel::Error)
        .map_err(|e| anyhow::anyhow!("{e}"))?;
    builder
        .commit_from_memory(&bytes)
        .with_context(|| format!("cannot initialize {name}"))
}

// Only the six byte-pinned, single-line Paddle character arrays use YAML.
// Reject anything outside this subset instead of interpreting YAML directives.
fn paddle(text: &str) -> Result<Vec<String>> {
    let (_, items) = text
        .split_once("  character_dict:\n")
        .context("missing alphabet")?;
    let mut out = vec![String::new()];
    for line in items.lines() {
        let v = line
            .strip_prefix("  - ")
            .context("invalid alphabet entry")?;
        let symbol = if let Some(v) = v.strip_prefix('\'') {
            v.strip_suffix('\'')
                .context("unpaired YAML quote")?
                .replace("''", "'")
        } else {
            v.to_owned()
        };
        ensure!(!symbol.is_empty() && symbol.len() <= 32, "invalid glyph");
        out.push(symbol);
    }
    out.push(" ".into());
    Ok(out)
}

pub struct Expert {
    pub model: Session,
    pub vocab: Vec<String>,
}

impl Expert {
    pub fn load(root: &Path, id: &str) -> Result<Self> {
        let model = session(
            root,
            id,
            if id == "pg" {
                rayon::current_num_threads().min(3)
            } else {
                1
            },
        )?;
        let vocab = match id {
            "pg" | "base" | "world" | "rtl" => {
                let (file, key, n) = if id == "pg" {
                    ("pg.json", "chars", 1)
                } else {
                    ("families.json", id, 2)
                };
                let mut meta: serde_json::Value = serde_json::from_slice(&weight(root, file)?)?;
                let mut v = vec![String::new(); n];
                v.extend(serde_json::from_value::<Vec<String>>(meta[key].take())?);
                v
            }
            "waraqa" => {
                let s = model
                    .metadata()?
                    .custom("alphabet")
                    .context("missing Waraqa vocabulary")?;
                let mut v = vec![String::new()];
                v.extend(serde_json::from_str::<Vec<String>>(&s)?);
                v
            }
            _ => paddle(std::str::from_utf8(&weight(root, &format!("{id}.yml"))?)?)?,
        };
        ensure!(
            vocab.len() > 2 && vocab.len() <= 100_000,
            "invalid character table"
        );
        Ok(Self { model, vocab })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn yaml_quotes_and_blanks() {
        assert_eq!(
            paddle("  character_dict:\n  - ''''\n  - '!'\n  - あ\n").unwrap(),
            ["", "'", "!", "あ", " "]
        );
        assert!(paddle("  character_dict:\n  - 'A\n").is_err());
    }
    #[test]
    fn reject_corruption_even_at_the_expected_length() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("weights.json");
        let original = fs::read(&path).unwrap();
        let mut pin = Pin {
            bytes: original.len() as u64,
            sha256: format!("{:x}", Sha256::digest(&original)),
        };
        assert_eq!(checked(&path, &pin).unwrap(), original);
        pin.sha256 = "0".repeat(64);
        assert!(
            checked(&path, &pin)
                .unwrap_err()
                .to_string()
                .contains("digest mismatch")
        );
        pin.bytes += 1;
        assert!(
            checked(&path, &pin)
                .unwrap_err()
                .to_string()
                .contains("length")
        );
    }

    #[test]
    fn reject_unknown_paths() {
        assert!(weight(Path::new("."), "../escape").is_err());
        assert!(
            WEIGHTS
                .values()
                .all(|v| v.bytes > 0 && v.sha256.len() == 64)
        );
    }
}
