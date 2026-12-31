//! Headless host for the application's actual PDF pipeline. It replaces
//! Tauri events and resource discovery, never the reader or the renderer.
#![allow(dead_code)]
extern crate self as tauri;
pub struct AppHandle;
#[path = "../../../../src-tauri/src/ocr/contracts.rs"]
mod contracts;
#[path = "../../../../src-tauri/src/ocr/normalize.rs"]
mod normalize;
#[path = "../../../../src-tauri/src/ocr/pdf.rs"]
mod pdf;
#[path = "../../../../src-tauri/src/ocr/pdf_image.rs"]
mod pdf_image;
#[path = "../../../../src-tauri/src/ocr/pdf_layout.rs"]
mod pdf_layout;
#[path = "../../../../src-tauri/src/ocr/pdf_mixed.rs"]
mod pdf_mixed;
#[path = "../../../../src-tauri/src/ocr/selection.rs"]
mod selection;
#[path = "../../../../src-tauri/src/ocr/validation.rs"]
mod validation;
use serde_json::json;
use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, atomic::AtomicBool},
    time::Instant,
};
mod private_temp {
    pub fn builder(p: &str) -> tempfile::Builder<'_, '_> {
        let mut b = tempfile::Builder::new();
        b.prefix(p);
        b
    }
}
mod registry {
    pub const OCR_IMAGE_FORMATS: &[&str] = &["png", "jpg", "tiff", "bmp", "webp"];
}
mod runtime {
    use super::*;
    pub struct ResolvedRuntime;
    pub fn selected_runtime(
        _: &AppHandle,
        _: &AtomicBool,
        _: &mut impl FnMut(&'static str, u8),
    ) -> Result<ResolvedRuntime, String> {
        Ok(ResolvedRuntime)
    }
}
mod converters {
    use super::*;
    pub struct ExternalCommandProgress<'a> {
        pub app: &'a AppHandle,
        pub job_id: &'a str,
        pub phase: &'a str,
        pub start: u8,
        pub max: u8,
    }
    pub fn engine_path(_: &AppHandle, id: &str) -> Result<PathBuf, String> {
        assert_eq!(id, "pdfium");
        Ok(PathBuf::from(
            env::var_os("PDFIUM_EXE").ok_or("Missing PDFium")?,
        ))
    }
    pub fn engine_command(path: &Path) -> Command {
        Command::new(path)
    }
    pub fn run_external_command_with_progress(
        cmd: &mut Command,
        _: &str,
        timeout: std::time::Duration,
        _: ExternalCommandProgress,
    ) -> Result<(), String> {
        let start = Instant::now();
        let mut child = cmd
            .stdout(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        loop {
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                return if status.success() {
                    Ok(())
                } else {
                    Err(format!("PDFium {status}"))
                };
            }
            if start.elapsed() > timeout {
                let _ = child.kill();
                let _ = child.wait();
                return Err("PDFium timeout".into());
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }
}
mod supervisor {
    use super::*;
    use std::sync::mpsc::{Receiver, channel};
    pub fn ensure_not_canceled(c: &AtomicBool) -> Result<(), String> {
        if c.load(std::sync::atomic::Ordering::Relaxed) {
            Err("canceled".into())
        } else {
            Ok(())
        }
    }
    pub fn emit(_: &AppHandle, _: contracts::OcrProgressV1) {}
    pub struct Worker {
        child: Child,
        messages: Receiver<String>,
    }
    impl Drop for Worker {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
    impl Worker {
        fn message(&self) -> Result<serde_json::Value, String> {
            let s = self
                .messages
                .recv_timeout(std::time::Duration::from_secs(180))
                .map_err(|e| e.to_string())?;
            let value: serde_json::Value = serde_json::from_str(&s).map_err(|e| e.to_string())?;
            if value.get("schemaVersion").is_some_and(|v| v != 1) {
                return Err("Invalid protocol".into());
            }
            Ok(value)
        }
        fn start() -> Result<Self, String> {
            let mut cmd = Command::new(env::var_os("MC_WORKER").ok_or("worker")?);
            cmd.args(["--serve", "--provider", "cpu", "--models"])
                .arg(env::var_os("MC_WEIGHTS").ok_or("models")?);
            if let Ok(threads) = env::var("MC_ENSEMBLE_THREADS") {
                cmd.args(["--threads", &threads]);
            }
            let mut child = cmd
                .env("OPENBLAS_NUM_THREADS", "1")
                .env("OMP_THREAD_LIMIT", "1")
                .env("OMP_NUM_THREADS", "1")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .map_err(|e| e.to_string())?;
            let (tx, messages) = channel();
            let out = child.stdout.take().unwrap();
            std::thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    if tx.send(line).is_err() {
                        break;
                    }
                }
            });
            let worker = Self { child, messages };
            if worker.message()?["type"] != "ready" {
                return Err("Missing ready signal".into());
            }
            Ok(worker)
        }
    }
    #[derive(Default)]
    pub struct OcrState {
        worker: Mutex<Option<Worker>>,
        pub pages: Mutex<Vec<f64>>,
        pub startup: Mutex<Option<f64>>,
    }
    impl OcrState {
        pub fn execute_worker(
            &self,
            _: &runtime::ResolvedRuntime,
            input: &Path,
            output: &Path,
            job: &str,
            _: Arc<AtomicBool>,
        ) -> Result<(), String> {
            let mut lock = self.worker.lock().unwrap();
            if lock.is_none() {
                let start = Instant::now();
                *lock = Some(Worker::start()?);
                *self.startup.lock().unwrap() = Some(start.elapsed().as_secs_f64() * 1000.);
            }
            let worker = lock.as_mut().unwrap();
            let start = Instant::now();
            let stdin = worker.child.stdin.as_mut().unwrap();
            writeln!(
                stdin,
                "{}",
                json!({"schemaVersion":1,"jobId":job,"input":input,"output":output})
            )
            .and_then(|_| stdin.flush())
            .map_err(|e| e.to_string())?;
            let reply = worker.message()?;
            if reply["type"] != "completed" || reply["jobId"] != job {
                return Err(format!("worker error {reply}"));
            }
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            self.pages.lock().unwrap().push(elapsed);
            eprintln!(
                "page {} {:.0} ms",
                self.pages.lock().unwrap().len(),
                elapsed
            );
            Ok(())
        }
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args_os().skip(1);
    let path = PathBuf::from(args.next().ok_or("PDF")?).canonicalize()?;
    let output = PathBuf::from(args.next().ok_or("output")?);
    let state = supervisor::OcrState::default();
    let time = Instant::now();
    let job = uuid::Uuid::new_v4().to_string();
    let result = pdf::recognize_pdf(
        &state,
        &AppHandle,
        &path,
        &job,
        Arc::new(AtomicBool::new(false)),
    )?;
    let elapsed = time.elapsed().as_secs_f64() * 1000.;
    if result.job_id != job {
        return Err("wrong result id".into());
    }
    let report = json!({"document":result,"elapsedMs":elapsed,"startupMs":*state.startup.lock().unwrap(),"recognitionMs":*state.pages.lock().unwrap()});
    selection::clear();
    serde_json::to_writer(fs::File::create_new(output)?, &report)?;
    Ok(())
}
