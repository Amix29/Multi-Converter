use reqwest::{
    blocking::Client,
    header::{CONTENT_RANGE, RANGE},
    redirect::Policy,
};
use std::io::Read;
use std::time::Duration;
pub(super) const MAX_REQUEST: u64 = 96 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;
pub(super) fn client(loopback: bool) -> Result<Client> {
    // Use the same provider as the Tauri updater even when repair runs first.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let builder = Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(120))
        .referer(false)
        .user_agent("Multi-Converter/repair");
    let builder = if loopback {
        builder.no_proxy().redirect(Policy::none())
    } else {
        builder.https_only(true).redirect(Policy::custom(|attempt| {
            if attempt.previous().len() < 5
                && attempt.url().host_str().is_some_and(|host| {
                    host == "github.com" || host.ends_with(".githubusercontent.com")
                })
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
    };
    builder
        .build()
        .map_err(|_| "Repair client unavailable".into())
}

pub(super) fn fetch(client: &Client, url: &str, start: u64, end: u64) -> Result<Vec<u8>> {
    if end <= start || end - start > MAX_REQUEST {
        return Err("Invalid bounds".into());
    }
    let range = format!("{start}-{}", end - 1);
    let response = client
        .get(url)
        .header(RANGE, format!("bytes={range}"))
        .header("Accept-Encoding", "identity")
        .send()
        .map_err(|_| "Network unavailable")?;
    let header = response
        .headers()
        .get(CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if response.status() != 206
        || header
            .strip_prefix(&format!("bytes {range}/"))
            .and_then(|total| total.parse::<u64>().ok())
            .is_none_or(|total| total < end)
        || response
            .content_length()
            .is_some_and(|len| len != end - start)
    {
        return Err("Component unavailable".into());
    }
    let mut data = Vec::with_capacity((end - start) as usize);
    response
        .take(end - start + 1)
        .read_to_end(&mut data)
        .map_err(|_| "Incomplete response")?;
    if data.len() as u64 != end - start {
        return Err("Incomplete transfer".into());
    }
    Ok(data)
}
