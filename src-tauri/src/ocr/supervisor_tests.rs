use super::*;
use std::path::PathBuf;

#[test]
fn runtime_progress_reports_each_real_preparation_stage() {
    assert_eq!(map_runtime_progress("extracting-runtime", 0), 2);
    assert_eq!(map_runtime_progress("extracting-runtime", 100), 5);
    assert_eq!(map_runtime_progress("verifying-runtime", 100), 8);
    assert_eq!(map_runtime_progress("verifying-models", 100), 10);
}

#[test]
fn cancellation_is_recorded_before_a_worker_pid_exists() {
    let state = OcrState::default();
    let canceled = state.reserve("cancel-before-start").unwrap();
    assert!(state.cancel("cancel-before-start"));
    assert!(canceled.load(Ordering::SeqCst));
    state.clear("cancel-before-start");
    assert!(!state.cancel("cancel-before-start"));
}

#[test]
fn shutdown_cancels_pending_ocr_even_if_worker_is_busy() {
    let state = OcrState::default();
    let canceled = state.reserve("exit-before-start").unwrap();
    let _busy = state.worker.lock().unwrap();
    state.shutdown();
    assert!(canceled.load(Ordering::SeqCst));
    state.clear("exit-before-start");
    state.shutdown();
}

#[test]
fn worker_start_honors_a_preexisting_cancellation() {
    let runtime = runtime::ResolvedRuntime {
        executable: PathBuf::from("worker-that-must-not-start"),
        models_dir: PathBuf::from("models-that-must-not-be-read"),
        provider: "cpu".to_string(),
    };
    let canceled = AtomicBool::new(true);
    let result = start_worker(&runtime, &canceled, |_| {
        panic!("a canceled worker must not be spawned")
    });
    let error = match result {
        Ok(_) => panic!("a canceled worker was spawned"),
        Err(error) => error,
    };
    assert!(error.starts_with("OCR_CANCELLED:"));
}

#[test]
fn stderr_capture_keeps_only_the_bounded_tail() {
    let tail = Arc::new(Mutex::new(Vec::new()));
    let bytes = vec![b'x'; STDERR_TAIL_BYTES + 64];
    append_stderr_tail(&tail, &bytes);
    let captured = tail.lock().unwrap();
    assert_eq!(captured.len(), STDERR_TAIL_BYTES);
    assert!(captured.iter().all(|byte| *byte == b'x'));
}

// Exercise the desktop supervisor and preview store with explicitly staged,
// local assets. A packaging test must still verify the selected runtime locks.
#[test]
#[ignore = "requires a locally staged native ensemble and its verified models"]
fn native_ensemble_reuses_worker_and_preserves_exact_text() {
    let path = |name| {
        let path = PathBuf::from(std::env::var_os(name).expect("missing native OCR path"));
        assert!(path.is_absolute());
        path
    };
    let runtime = runtime::ResolvedRuntime {
        executable: path("MULTI_CONVERTER_OCR_CORPUS_EXECUTABLE"),
        models_dir: path("MULTI_CONVERTER_OCR_CORPUS_MODELS"),
        provider: "cpu".into(),
    };
    check_native_reader(runtime.executable, runtime.models_dir);
}
pub(crate) fn check_native_reader(executable: PathBuf, models_dir: PathBuf) {
    let runtime = runtime::ResolvedRuntime {
        executable,
        models_dir,
        provider: "cpu".into(),
    };
    let fixtures = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("tests/fixtures/ocr/quality");
    let state = OcrState::default();
    let mut first_pid = None;
    for lang in [
        "fr", "en", "it", "es", "pt", "de", "ru", "ar", "zh-CN", "ja",
    ] {
        let id = format!("{lang}-classic-notice");
        let source = fixtures.join("images").join(format!("{id}.png"));
        let source = source.to_str().unwrap();
        let data: serde_json::Value =
            serde_json::from_slice(&fs::read(fixtures.join(format!("{lang}.json"))).unwrap())
                .unwrap();
        let lines: Vec<String> = serde_json::from_value(data["classic"][1].clone()).unwrap();
        let prepared = validation::prepare_image(source).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("result.json");
        let canceled = state.reserve(&id).unwrap();
        state
            .execute_worker(&runtime, &prepared.path, &output, &id, canceled)
            .unwrap();
        let pid = state.active.lock().unwrap().as_ref().unwrap().pid;
        assert_ne!(pid, 0);
        assert_eq!(*first_pid.get_or_insert(pid), pid);
        state.clear(&id);
        let mut result: OcrDocumentResultV1 =
            serde_json::from_slice(&fs::read(&output).unwrap()).unwrap();
        assert_eq!(result.job_id, id);
        super::super::selection::attach_image(
            &mut result,
            &output,
            source,
            prepared.width,
            prepared.height,
        )
        .unwrap();
        normalize::normalize_result(&mut result).unwrap();
        assert_eq!(result.pages.len(), 1);
        let page = &result.pages[0];
        assert!(page.selection_preview.is_some());
        assert_eq!(page.coordinate_space.as_deref(), Some("source"));
        assert_eq!((page.width, page.height), (prepared.width, prepared.height));
        assert_eq!(
            page.blocks
                .iter()
                .map(|b| b.text.as_str())
                .collect::<Vec<_>>(),
            lines,
            "{lang}"
        );
        assert_eq!(result.text, lines.join("\n"), "{lang}");
    }
    state.shutdown();
    assert!(state.worker.lock().unwrap().is_none());
}
