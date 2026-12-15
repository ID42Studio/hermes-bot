//! Serves bot-made HTML previews from their own `hermes-preview:` origin.
//!
//! A `srcdoc` iframe inherits the app's Content-Security-Policy, which blocks
//! inline scripts, so the preview bridge (link handling, height reports and
//! the button contrast repair) never ran in the installed app. A document
//! loaded from this scheme gets its own policy from the response header below.
//! The frame stays sandboxed without `allow-same-origin`, so it is still an
//! opaque origin that cannot reach the app or Tauri IPC.

use std::borrow::Cow;
use std::collections::VecDeque;
use std::sync::Mutex;

use tauri::http::{Request, Response, StatusCode};

pub const SCHEME: &str = "hermes-preview";

/// Same rules as `HTML_CSP` in `src/files/html-preview.ts`, minus
/// `frame-ancestors`: as a header it would stop the app from embedding it.
const CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; \
img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; \
form-action 'none'; base-uri 'none'; object-src 'none'";

const MAX_ENTRIES: usize = 32;
const MAX_BYTES: usize = 24 * 1024 * 1024;

#[derive(Default)]
pub struct PreviewStore {
    inner: Mutex<Store>,
}

#[derive(Default)]
struct Store {
    next: u64,
    entries: VecDeque<(String, Vec<u8>)>,
}

impl PreviewStore {
    pub fn put(&self, html: String) -> Result<String, String> {
        if html.len() > MAX_BYTES {
            return Err("too large".into());
        }
        let mut store = self.inner.lock().map_err(|_| "busy".to_string())?;
        store.next += 1;
        let id = format!("p{}-{:x}", store.next, rand_suffix());
        store.entries.push_back((id.clone(), html.into_bytes()));
        while store.entries.len() > MAX_ENTRIES {
            store.entries.pop_front();
        }
        Ok(id)
    }

    fn get(&self, id: &str) -> Option<Vec<u8>> {
        let store = self.inner.lock().ok()?;
        store
            .entries
            .iter()
            .find(|(key, _)| key == id)
            .map(|(_, bytes)| bytes.clone())
    }

    pub fn respond(&self, request: &Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
        let id = request
            .uri()
            .path()
            .trim_start_matches('/')
            .split(['/', '?', '#'])
            .next()
            .unwrap_or("")
            .to_string();
        match self.get(&id) {
            Some(bytes) => Response::builder()
                .status(StatusCode::OK)
                .header("Content-Type", "text/html; charset=utf-8")
                .header("Content-Security-Policy", CSP)
                .header("X-Content-Type-Options", "nosniff")
                .header("Referrer-Policy", "no-referrer")
                .header("Cache-Control", "no-store")
                .body(Cow::Owned(bytes))
                .unwrap_or_else(|_| not_found()),
            None => not_found(),
        }
    }
}

fn not_found() -> Response<Cow<'static, [u8]>> {
    let mut response = Response::new(Cow::Borrowed(&b"not found"[..]));
    *response.status_mut() = StatusCode::NOT_FOUND;
    response
}

fn rand_suffix() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos() as u64)
        .unwrap_or(0);
    nanos ^ (std::process::id() as u64).rotate_left(32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_a_stored_page_with_its_own_policy() {
        let store = PreviewStore::default();
        let id = store.put("<p>hi</p>".into()).unwrap();
        let request = Request::builder()
            .uri(format!("{SCHEME}://localhost/{id}"))
            .body(Vec::new())
            .unwrap();
        let response = store.respond(&request);
        assert_eq!(response.status(), StatusCode::OK);
        assert!(response.headers()["Content-Security-Policy"]
            .to_str()
            .unwrap()
            .contains("script-src 'unsafe-inline'"));
        assert_eq!(&response.body()[..], b"<p>hi</p>");
    }

    #[test]
    fn forgets_old_pages_and_unknown_ids() {
        let store = PreviewStore::default();
        let first = store.put("a".into()).unwrap();
        for _ in 0..MAX_ENTRIES {
            store.put("b".into()).unwrap();
        }
        assert!(store.get(&first).is_none());
        let request = Request::builder()
            .uri(format!("{SCHEME}://localhost/nope"))
            .body(Vec::new())
            .unwrap();
        assert_eq!(store.respond(&request).status(), StatusCode::NOT_FOUND);
    }
}
