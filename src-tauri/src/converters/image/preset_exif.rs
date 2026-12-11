use super::*;
use std::io::Cursor;

/// Rebuild an EXIF IFD using only known capture fields. Dropping GPS pointers
/// alone would leave the coordinates and arbitrary private tags in the file.
pub(super) fn capture_metadata(original: &[u8]) -> Result<Option<Vec<u8>>> {
    let exif = exif::Reader::new()
        .read_from_container(&mut Cursor::new(original))
        .or_else(|_| exif::Reader::new().read_raw(original.to_vec()))
        .map_err(|error| ConvertError::Message(format!("Métadonnées EXIF illisibles : {error}")))?;
    let mut writer = exif::experimental::Writer::new();
    let mut count = 0;
    for field in exif.fields().filter(|field| {
        field.ifd_num == exif::In::PRIMARY
            && matches!(
                field.tag,
                exif::Tag::Make
                    | exif::Tag::Model
                    | exif::Tag::DateTime
                    | exif::Tag::DateTimeOriginal
                    | exif::Tag::ExposureTime
                    | exif::Tag::FNumber
                    | exif::Tag::PhotographicSensitivity
                    | exif::Tag::FocalLength
                    | exif::Tag::LensMake
                    | exif::Tag::LensModel
            )
    }) {
        writer.push_field(field);
        count += 1;
    }
    if count == 0 {
        return Ok(None);
    }
    let mut output = Cursor::new(Vec::new());
    writer.write(&mut output, false).map_err(|error| {
        ConvertError::Message(format!("Métadonnées EXIF non exportables : {error}"))
    })?;
    Ok(Some(output.into_inner()))
}
