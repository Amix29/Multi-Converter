//! Fingerprint the Windows payload at build time, outside the installed directory.
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Write};
use std::path::Path;

fn collect(path: &Path, target: &str, output: &mut fs::File) {
    if path.is_dir() {
        let mut files = fs::read_dir(path)
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        files.sort_by_key(|entry| entry.file_name());
        for entry in files {
            collect(
                &entry.path(),
                &format!("{target}/{}", entry.file_name().to_str().unwrap()),
                output,
            );
        }
    } else {
        let mut hasher = Sha256::new();
        let size = io::copy(&mut fs::File::open(path).unwrap(), &mut hasher).unwrap();
        writeln!(output, "{target}\t{size}\t{:x}", hasher.finalize()).unwrap();
    }
}

pub fn generate() {
    let mut output =
        fs::File::create(Path::new(&std::env::var_os("OUT_DIR").unwrap()).join("installed.tsv"))
            .unwrap();
    let ensemble = std::env::var_os("MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE").is_some();
    for (source, target) in [
        ("binaries/ffmpeg-x86_64-pc-windows-msvc.exe", "ffmpeg.exe"),
        ("binaries/ffprobe-x86_64-pc-windows-msvc.exe", "ffprobe.exe"),
        ("bundled-engines/pdfium", "engines/pdfium"),
        ("bundled-engines/pandoc", "engines/pandoc"),
        ("bundled-engines/libvips", "engines/libvips"),
        (
            "bundled-engine-profiles/windows-x64/v3/libreoffice",
            "engines/libreoffice/compatible",
        ),
        (
            "bundled-engine-profiles/windows-x64/native-system/ocr",
            "ocr/native-v1",
        ),
    ] {
        if ensemble && target == "ocr/native-v1" {
            continue;
        }
        println!("cargo:rerun-if-changed={source}");
        collect(Path::new(source), target, &mut output);
    }
    const INDEX: &str = "../tools/windows-footprint/repair-index.tsv";
    println!("cargo:rerun-if-changed={INDEX}");
    let inventory =
        fs::read(Path::new(&std::env::var_os("OUT_DIR").unwrap()).join("installed.tsv")).unwrap();
    let index = fs::read_to_string(INDEX).unwrap();
    // The historical index ends with 549 PP-OCRv6 resource rows. Its
    // immutable prefix still describes exactly the other Windows tools.
    if ensemble {
        assert_eq!(
            format!(
                "{:x}",
                Sha256::digest(index.replace("\r\n", "\n").as_bytes())
            ),
            "95e77f264487410b5fba424d72ac8ed912d50618386092046d8b01539545c8c2",
            "Review the non-OCR ranges after changing repair-index.tsv"
        );
        assert_eq!(
            format!("{:x}", Sha256::digest(&inventory)),
            "1e470857babf1d1d6dbee35b5b48cb210d86bcee1faea2ab29c197d944a0bea7",
            "Non-OCR Windows files differ from their approved repair ranges"
        );
        return;
    }
    assert_eq!(
        format!("{:x}", Sha256::digest(&inventory)),
        index.lines().next().unwrap(),
        "Staged engine files changed. Regenerate the Windows repair index with tools/windows-footprint/repair_index.py using OUT_DIR/installed.tsv."
    );
    assert_eq!(
        index
            .lines()
            .skip(1)
            .filter(|row| !row.starts_with('@'))
            .count(),
        inventory.iter().filter(|&&b| b == b'\n').count()
    );
}
