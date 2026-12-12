use glib::prelude::*;

#[test]
fn variant_str_double_ended() {
    let v = ["entrée", "skip", "", "中", "skip", "🚀"]
        .as_slice()
        .to_variant();
    let mut it = v.array_iter_str().unwrap();
    assert_eq!(it.next(), Some("entrée"));
    assert_eq!(it.next_back(), Some("🚀"));
    assert_eq!(it.nth(1), Some(""));
    assert_eq!(it.nth_back(1), Some("中"));
    assert_eq!(it.next(), None);
    assert_eq!(it.next_back(), None);
    assert_eq!(v.array_iter_str().unwrap().last(), Some("🚀"));
    let empty: &[&str] = &[];
    assert_eq!(empty.to_variant().array_iter_str().unwrap().last(), None);
}
