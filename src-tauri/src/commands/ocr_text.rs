use super::{
    CommandResult,
    export::{ExportResult, export_to_folder},
};
use tauri::async_runtime;

#[tauri::command]
pub(crate) async fn export_ocr_text(
    text: String,
    destination_dir: String,
) -> CommandResult<ExportResult> {
    if text.len() > 64 * 1024 * 1024 {
        return Err("OCR text exceeds size limit".into());
    }
    async_runtime::spawn_blocking(move || {
        let temp = crate::private_temp::builder("multi-converter-")
            .tempdir()
            .map_err(|e| e.to_string())?;
        let file = temp.path().join("Texte-extrait.txt");
        std::fs::write(&file, text).map_err(|e| e.to_string())?;
        export_to_folder(
            vec![file.to_string_lossy().into_owned()],
            destination_dir,
            Some(temp.path().to_string_lossy().into_owned()),
            None,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn text_export_preserves_accents_and_never_overwrites_existing_text() {
        let destination = tempfile::tempdir().unwrap();
        let original = destination.path().join("Texte-extrait.txt");
        std::fs::write(&original, "original").unwrap();
        let result = tauri::async_runtime::block_on(export_ocr_text(
            "Été\nÀ bientôt\u{000c}Page 2".into(),
            destination.path().to_string_lossy().into_owned(),
        ))
        .unwrap();
        let result = serde_json::to_value(result).unwrap();
        let output = result["files"][0].as_str().unwrap();
        assert_eq!(
            std::fs::read_to_string(output).unwrap(),
            "Été\nÀ bientôt\u{000c}Page 2"
        );
        assert_eq!(std::fs::read_to_string(original).unwrap(), "original");
    }
}
