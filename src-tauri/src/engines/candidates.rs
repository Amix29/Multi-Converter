use crate::registry::Format;

pub(crate) fn engine_candidates(
    source: &Format,
    target_id: &str,
    target_category_id: &str,
    builtin_engine: &str,
) -> Vec<&'static str> {
    if builtin_engine == "ffmpeg" {
        return vec!["ffmpeg", "ffprobe"];
    }
    if builtin_engine == "pdfium" {
        return vec!["pdfium"];
    }
    if source.category_id == "images" && target_category_id == "images" {
        if target_id == "svg" {
            return vec!["non-integrated"];
        }
        if source.id == "svg" {
            return vec!["resvg", "rust-image"];
        }
        if matches!(source.id, "png" | "jpg" | "webp" | "tiff")
            && matches!(target_id, "png" | "jpg" | "webp" | "tiff")
        {
            return vec!["libvips", "rust-image"];
        }
        return vec!["rust-image"];
    }
    if source.category_id == "documents" && target_category_id == "documents" {
        if source.id == "doc" {
            return vec!["libreoffice"];
        }
        if source.id == "pdf" {
            return vec!["pdf-extract", "rust-text"];
        }
        if office_like(source.id) && is_layoutless_document_target(target_id) {
            return vec!["rust-text"];
        }
        if prefers_pandoc(source.id, target_id) {
            return vec!["pandoc", "rust-text"];
        }
        // Calc's CSV importer cannot export Writer documents.
        if source.id == "csv" && is_rich_document_target(target_id) {
            return vec!["rust-text"];
        }
        if prefers_libreoffice(source.id, target_id) {
            return vec!["libreoffice", "rust-text"];
        }
        if target_id == "pdf" {
            return vec!["rust-text"];
        }
        return vec!["rust-text"];
    }
    match source.category_id {
        _ if builtin_engine == "image" => vec!["rust-image"],
        _ if builtin_engine == "text" => vec!["rust-text"],
        _ => vec!["non-integrated"],
    }
}

pub(crate) fn is_rich_document_target(target_id: &str) -> bool {
    matches!(target_id, "docx" | "odt" | "rtf")
}

fn is_layoutless_document_target(target_id: &str) -> bool {
    matches!(target_id, "txt" | "md" | "csv" | "json" | "xml")
}

pub(crate) fn office_like(format_id: &str) -> bool {
    matches!(format_id, "doc" | "docx" | "odt" | "rtf")
}

fn prefers_libreoffice(source_id: &str, target_id: &str) -> bool {
    office_like(source_id)
        || office_like(target_id)
        || (target_id == "pdf" && !matches!(source_id, "txt" | "csv" | "json" | "xml" | "md"))
}

fn prefers_pandoc(source_id: &str, target_id: &str) -> bool {
    matches!(source_id, "md" | "html" | "epub" | "docx")
        && matches!(target_id, "md" | "html" | "epub" | "docx")
}
