use super::*;

/// WebP quality and TIFF Deflate use the existing bundled encoders.
pub(super) fn save(
    normalized: &Path,
    output: &Path,
    quality: QualityProfile,
    command: &mut Command,
) -> Result<()> {
    let extension = output
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let lossless = quality == QualityProfile::Lossless;
    let q = match quality {
        QualityProfile::Compact => "40",
        QualityProfile::Balanced => "75",
        _ => "95",
    };
    if extension == "webp" {
        command.arg("webpsave").arg(normalized).arg(output).args([
            "--effort",
            "6",
            "--alpha-q",
            "100",
        ]);
        if lossless {
            command.args(["--lossless", "--exact"]);
        } else {
            command.args(["--Q", q]);
        }
    } else if matches!(extension.as_str(), "tif" | "tiff") {
        command.arg("tiffsave").arg(normalized).arg(output).args([
            "--compression",
            "deflate",
            "--predictor",
            "horizontal",
            "--level",
            "9",
        ]);
    } else {
        return Err(ConvertError::Message(
            "Unsupported image compression".into(),
        ));
    }
    Ok(())
}
