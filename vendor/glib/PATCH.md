# GLib 0.18.5 for GTK 3

The Linux desktop dependency graph still requires the 0.18 series.
The source is the [published MIT crate](https://static.crates.io/crates/glib/glib-0.18.5.crate)
with SHA-256 `233daaf6e83ae6a12a52055f568f9d7cf4671dabb78ff9560ab6da230ce00ee5`.
Keep the upstream LICENSE and COPYRIGHT files with this copy.

The only change to the original files is the two-line fix from
[gtk-rs/gtk-rs-core#1343](https://github.com/gtk-rs/gtk-rs-core/pull/1343)
for [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html).
In `src/variant_iter.rs`, the shared iterator macro passes a mutable reference
to a mutable pointer because `g_variant_get_child` writes to the output slot.
The patched file has SHA-256
`a0f5ee8acb8faa089bcdfbc9a57372609fce7654026ccef7d9a224d05a654ccc`.

From the repository root on Linux, run these checks with GLib development
headers installed. Use a temporary copy to keep Cargo build outputs separate.

```sh
cargo tree --locked --manifest-path src-tauri/Cargo.toml -i glib
node scripts/test-rust-contracts.mjs
stage=$(mktemp -d)
cp -R vendor/glib "$stage/glib"
cargo test --manifest-path "$stage/glib/Cargo.toml" --lib variant_iter
cargo test --manifest-path "$stage/glib/Cargo.toml" --test variant_str_backport
```

The added regression test exercises all five affected methods. The source
check guards the pointer fix since undefined behavior can escape a runtime
test. Version-based scanners can still report 0.18.5. Keep the warning visible.
Remove this directory, the Cargo patch and its contract checks when the entire
Linux graph uses a fixed upstream release (0.20.0 or later). Regenerate the
desktop lockfile and repeat the Linux validation then.
