use super::*;

const ROW: &str = "ocr/model\t3\tba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const MAP: &str = "hash\n@test\tarchive.zip\ntest\t10\t3\t0";

#[test]
fn startup_groups_cover_each_engine_once() {
    use crate::engines::RepairScope::*;
    for (group, ids) in [
        (Reader, &["ocr", "pdfium", "libvips"][..]),
        (Media, &["ffmpeg", "ffprobe"][..]),
        (Documents, &["libreoffice", "pandoc"][..]),
    ] {
        for id in ids {
            assert!(selected(id, None));
            for candidate in [Reader, Media, Documents] {
                assert_eq!(selected(id, Some(candidate)), candidate == group);
            }
        }
    }
}

#[test]
fn detects_same_length_damage_and_skips_a_healthy_inventory() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let parts = missing(root, ROW, MAP, None, false).unwrap();
    assert_eq!(parts.len(), 1);
    assert!(apply(root, &parts[0], b"bad").is_err());
    apply(root, &parts[0], b"abc").unwrap();
    assert!(missing(root, ROW, MAP, None, false).unwrap().is_empty());
    assert_eq!(repair(root, ROW, None).unwrap().downloaded_bytes, 0);
    std::fs::write(root.join("ocr/model"), b"abd").unwrap();
    assert_eq!(missing(root, ROW, MAP, None, false).unwrap().len(), 1);
}

#[test]
fn never_combines_distinct_sources_or_large_gaps() {
    let dir = tempfile::tempdir().unwrap();
    let rows = [ROW; 4].join("\n");
    let idx = "hash\n@test\ta.zip\n@other\tb.zip\ntest\t10\t3\t0\ntest\t120\t3\t0\ntest\t800\t3\t0\nother\t810\t3\t0";
    let parts = missing(dir.path(), &rows, idx, None, false).unwrap();
    assert_eq!(group_end(&parts), 2);
    assert_eq!(group_end(&parts[2..]), 1);
}

#[test]
fn filtered_inventory_keeps_the_correct_range() {
    use crate::engines::RepairScope::*;
    let dir = tempfile::tempdir().unwrap();
    let inventory = format!("{}\n{ROW}", ROW.replace("ocr/model", "ffprobe.exe"));
    let map = "hash\n@test\tarchive.zip\ntest\t10\t3\t0\ntest\t35\t3\t0";
    assert!(
        missing(dir.path(), &inventory, map, Some(Documents), false)
            .unwrap()
            .is_empty()
    );
    let reader = missing(dir.path(), &inventory, map, Some(Reader), false).unwrap();
    let media = missing(dir.path(), &inventory, map, Some(Media), false).unwrap();
    let without_old = missing(dir.path(), &inventory, map, None, true).unwrap();
    assert_eq!(without_old.len(), 1);
    assert_eq!(without_old[0].offset, 10);
    assert_eq!(reader.len(), 1);
    assert_eq!(reader[0].offset, 35);
    assert_eq!(media.len(), 1);
    assert_eq!(media[0].offset, 10);
}
