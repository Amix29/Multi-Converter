//! Fixed WebView scenario for disposable CI packages only. No test IPC commands.
use tauri::{Listener, Wry, plugin::TauriPlugin};

pub fn plugin() -> TauriPlugin<Wry> {
    assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
    let options: serde_json::Value =
        serde_json::from_str(&std::env::var("MC_PACKAGE_PROOF").unwrap()).unwrap();
    let imports = include_str!("imports.js").trim_start_matches("export ");
    let health = include_str!("health.js").trim_start_matches("export ");
    let scenario = include_str!("scenario.js");
    tauri::plugin::Builder::new("package-proof")
        .js_init_script(format!("window.addEventListener('load', () => {{ const fixture = {options}; {imports} {health} {scenario} }}, {{once:true}});"))
        .setup(|app, _| {
            let handle = app.clone();
            app.once("mc-package-result", move |event| {
                let report: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
                println!("MC_PACKAGE_RESULT {report}");
                handle.exit(if report["passed"] == true { 0 } else { 1 });
            });
            Ok(())
        })
        .build()
}
