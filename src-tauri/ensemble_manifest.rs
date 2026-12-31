//! Pin the selected repair catalogue in the binary. Never read a manifest
//! from the installed application, a user preference or the network.
use std::{env, fs, path::PathBuf, process::Command};

pub fn generate() {
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("ensemble.json");
    let release = env::var("PROFILE").as_deref() == Ok("release");
    let target = match env::var("TARGET").unwrap().as_str() {
        "x86_64-pc-windows-msvc" => "windows-x64",
        "x86_64-unknown-linux-gnu" => "linux-x64",
        "aarch64-apple-darwin" => "macos-aarch64",
        _ => "unsupported",
    };
    let folder = format!("../.local-only/ocr-ensemble/{target}");
    let marker = format!("{folder}/development.json");
    println!("cargo:rerun-if-env-changed=MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE");
    println!("cargo:rerun-if-env-changed=MULTI_CONVERTER_OCR_ENSEMBLE_DEV");
    let enabled = if release {
        env::var_os("MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE").is_some()
    } else {
        // A broad watch on the checkout would invalidate Cargo whenever
        // a test writes output. The wrappers also signal first activation.
        for path in [&marker, &folder, "../.local-only/ocr-ensemble"] {
            if std::path::Path::new(path).exists() {
                println!("cargo:rerun-if-changed={path}");
                break;
            }
        }
        std::path::Path::new(&marker).is_file()
    };
    if !enabled {
        fs::write(out, b"").unwrap();
        return;
    }
    for file in [
        "../scripts/stage-ocr-ensemble.mjs",
        "../scripts/lib/ocr-ensemble-profile.mjs",
        "../tools/ocr-runtime/native-ensemble/weights.json",
        "../tools/ocr-runtime/native-ensemble/legal/runtime/ranges.json",
    ] {
        println!("cargo:rerun-if-changed={file}");
    }
    let mut child = Command::new("node");
    child
        .args([
            "../scripts/stage-ocr-ensemble.mjs",
            "--target",
            target,
            "--emit",
        ])
        .arg(out);
    if release {
        println!("cargo:rerun-if-changed={folder}/release.json");
        println!("cargo:rerun-if-changed=bundled-engine-profiles/{target}/ensemble");
        child.arg("--release");
    }
    assert!(
        child.status().expect("check OCR pins").success(),
        "Invalid OCR profile"
    );
}
