// linuxdeploy adds $ORIGIN to the run path of every ELF file in an AppImage
// and strips the others. A worker that already has it stays byte-identical,
// so the installed copy still matches its published checksum.
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        println!("cargo:rustc-link-arg-bins=-Wl,--enable-new-dtags,-rpath,$ORIGIN");
    }
}
