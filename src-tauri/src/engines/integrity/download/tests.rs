use super::*;
use std::io::Write;
use std::net::TcpListener;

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
    let parts = missing(root, ROW, MAP, None).unwrap();
    assert_eq!(parts.len(), 1);
    assert!(apply(root, &parts[0], b"bad").is_err());
    apply(root, &parts[0], b"abc").unwrap();
    assert!(missing(root, ROW, MAP, None).unwrap().is_empty());
    assert_eq!(repair(root, ROW, None).unwrap().downloaded_bytes, 0);
    std::fs::write(root.join("ocr/model"), b"abd").unwrap();
    assert_eq!(missing(root, ROW, MAP, None).unwrap().len(), 1);
}

#[test]
fn requires_exact_partial_response_and_discards_partial_output() {
    for (status, range, body, ok) in [
        ("206 Partial Content", "10-12", "abc", true),
        ("206 Partial Content", "10-12", "ab", false),
        ("206 Partial Content", "9-11", "abc", false),
        ("206 Partial Content", "10-12/invalid", "abc", false),
        ("200 OK", "10-12", "abc", false),
    ] {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/component", server.local_addr().unwrap());
        let task = std::thread::spawn(move || {
            let (mut socket, _) = server.accept().unwrap();
            let mut reader = std::io::BufReader::new(&socket);
            let mut request = String::new();
            while !request.ends_with("\r\n\r\n") {
                if std::io::BufRead::read_line(&mut reader, &mut request).unwrap() == 0 {
                    break;
                }
            }
            assert!(request.to_lowercase().contains("range: bytes=10-12"));
            write!(socket,"HTTP/1.1 {status}\r\nContent-Range: bytes {range}/33\r\nConnection: close\r\n\r\n{body}").unwrap();
        });
        let result = fetch(&client(true).unwrap(), &url, 10, 13);
        task.join().unwrap();
        assert_eq!(result.is_ok(), ok);
    }
}
#[test]
fn never_combines_distinct_sources_or_large_gaps() {
    let dir = tempfile::tempdir().unwrap();
    let rows = [ROW; 4].join("\n");
    let idx = "hash\n@test\ta.zip\n@other\tb.zip\ntest\t10\t3\t0\ntest\t120\t3\t0\ntest\t800\t3\t0\nother\t810\t3\t0";
    let parts = missing(dir.path(), &rows, idx, None).unwrap();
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
        missing(dir.path(), &inventory, map, Some(Documents))
            .unwrap()
            .is_empty()
    );
    let reader = missing(dir.path(), &inventory, map, Some(Reader)).unwrap();
    let media = missing(dir.path(), &inventory, map, Some(Media)).unwrap();
    assert_eq!(reader.len(), 1);
    assert_eq!(reader[0].offset, 35);
    assert_eq!(media.len(), 1);
    assert_eq!(media[0].offset, 10);
}
