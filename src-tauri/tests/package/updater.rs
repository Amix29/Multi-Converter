//! Isolated updater host. The released 1.0.6 binary only accepts production metadata.
//! Never change its endpoints or put the CI signing key in a product build.
use std::{env, fs, path::PathBuf};
use tauri_plugin_updater::UpdaterExt;

fn main() {
    if env::var_os("MC_UPDATE_FIXTURE").is_none() {
        return;
    }
    assert_eq!(env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
    let root = PathBuf::from(env::var_os("RUNNER_TEMP").unwrap())
        .canonicalize()
        .unwrap();
    let exe = PathBuf::from(env::var_os("MC_UPDATE_FIXTURE").unwrap())
        .canonicalize()
        .unwrap();
    assert!(exe.starts_with(&root) && exe.is_file());
    let port: u16 = env::var("MC_UPDATE_PORT").unwrap().parse().unwrap();
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    context.package_info_mut().version = "1.0.6".parse().unwrap();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .expect("initialize updater test host");
    let builder = app
        .handle()
        .updater_builder()
        .endpoints(vec![
            format!("http://127.0.0.1:{port}/latest.json")
                .parse()
                .unwrap(),
        ])
        .unwrap()
        .pubkey(
            fs::read_to_string(root.join("ci-updater.key.pub"))
                .unwrap()
                .trim(),
        )
        .executable_path(&exe);
    #[cfg(windows)]
    let builder = builder
        .installer_arg("/S")
        .installer_arg(format!("/D={}", env::var("MC_INSTALL_DIR").unwrap()));
    let updater = builder.build().unwrap();
    tauri::async_runtime::block_on(async {
        let update = updater
            .check()
            .await
            .unwrap()
            .expect("expected newer build")
            .restart_after_install(false);
        assert_eq!(update.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(update.current_version, "1.0.6");
        let mut bytes = update.download(|_, _| {}, || {}).await.unwrap();
        bytes[0] ^= 1;
        assert!(
            update.verify(&bytes).is_err(),
            "modified update was trusted"
        );
        bytes[0] ^= 1;
        if env::var_os("MC_VERIFY_ONLY").is_some() {
            update.verify(&bytes).unwrap();
        } else {
            update.install(bytes).expect("install signed candidate");
        }
    });
}
