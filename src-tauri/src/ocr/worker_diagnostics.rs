use super::*;

pub(super) fn capture_stderr(mut stderr: ChildStderr) -> Arc<Mutex<Vec<u8>>> {
    let tail = Arc::new(Mutex::new(Vec::new()));
    let captured = tail.clone();
    std::thread::spawn(move || {
        let mut buffer = [0u8; 4096];
        while let Ok(read) = stderr.read(&mut buffer) {
            if read == 0 {
                break;
            }
            append_stderr_tail(&captured, &buffer[..read]);
        }
    });
    tail
}

pub(super) fn append_stderr_tail(tail: &Arc<Mutex<Vec<u8>>>, bytes: &[u8]) {
    let mut tail = tail.lock().unwrap_or_else(|error| error.into_inner());
    if bytes.len() >= STDERR_TAIL_BYTES {
        tail.clear();
        tail.extend_from_slice(&bytes[bytes.len() - STDERR_TAIL_BYTES..]);
        return;
    }
    let overflow = tail
        .len()
        .saturating_add(bytes.len())
        .saturating_sub(STDERR_TAIL_BYTES);
    if overflow > 0 {
        tail.drain(..overflow);
    }
    tail.extend_from_slice(bytes);
}

pub(super) fn worker_runtime_error(
    code: &str,
    message: &str,
    tail: &Arc<Mutex<Vec<u8>>>,
) -> String {
    let tail = tail.lock().unwrap_or_else(|error| error.into_inner());
    let detail = bounded_detail(&String::from_utf8_lossy(&tail));
    if detail.trim().is_empty() {
        format!("{code}:{message}")
    } else {
        format!("{code}:{message} Détail moteur : {detail}")
    }
}
