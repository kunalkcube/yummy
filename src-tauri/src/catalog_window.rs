use crate::network::catalog_url;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use tauri::{
    ipc::Channel, webview::NewWindowResponse, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};
use tokio::sync::mpsc;

const PREFIX: &str = "catalog-player-";
const MESSAGE_PREFIX: &str = "yummy-playback:";
const CLOSED: &str = r#"{"type":"closed"}"#;
static NEXT_WINDOW: AtomicU64 = AtomicU64::new(1);

#[tauri::command]
pub async fn open_catalog_player(
    app: AppHandle,
    base_url: String,
    title: String,
    user_agent: String,
    script: String,
    events: Channel<String>,
) -> Result<String, String> {
    let mut page = catalog_url(&base_url)?;
    page.set_path("/mobile/home");
    page.set_query(Some("app=1"));
    let origin = page.origin();
    if script.len() > 100_000 || user_agent.len() > 512 {
        return Err("Invalid Catalog player configuration".into());
    }
    let label = format!("{PREFIX}{}", NEXT_WINDOW.fetch_add(1, Ordering::Relaxed));
    let (sender, mut receiver) = mpsc::channel::<String>(64);
    // WebKit can drop a window callback while Wry still holds its window map.
    // Keep the IPC channel (whose destructor sends a final JS message) off that thread.
    tauri::async_runtime::spawn(async move {
        while let Some(message) = receiver.recv().await {
            let closed = message == CLOSED;
            if events.send(message).is_err() || closed {
                break;
            }
        }
    });
    let messages = sender.clone();
    let load_origin = origin.clone();
    let script = Arc::new(script);
    let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(page))
        .title(title.chars().take(120).collect::<String>())
        .inner_size(1080.0, 640.0)
        .min_inner_size(420.0, 300.0)
        .visible(false)
        .incognito(true)
        .user_agent(&user_agent)
        .initialization_script(
            "if (window.top === window) window.open = function () { return null; };",
        )
        .on_navigation(move |url| url.origin() == origin && url.path() == "/mobile/home")
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_document_title_changed(move |_, title| {
            if let Some(message) = title
                .strip_prefix(MESSAGE_PREFIX)
                .filter(|message| message.len() <= 4096)
            {
                let _ = messages.try_send(message.to_owned());
            }
        })
        .on_page_load(move |window, payload| {
            if payload.url().origin() != load_origin
                || !matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
            {
                return;
            }
            let script = script.clone();
            tauri::async_runtime::spawn(async move {
                if window.eval(script.as_str()).is_ok() {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            });
        })
        .build()
        .map_err(|_| "Could not open the Catalog player")?;
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let sender = sender.clone();
            tauri::async_runtime::spawn(async move {
                let _ = sender.send(CLOSED.to_owned()).await;
            });
        }
    });
    Ok(label)
}

#[tauri::command]
pub async fn close_catalog_player(app: AppHandle, label: String) -> Result<(), String> {
    if !label
        .strip_prefix(PREFIX)
        .is_some_and(|id| id.parse::<u64>().is_ok())
    {
        return Err("Invalid Catalog window".into());
    }
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.destroy();
    }
    Ok(())
}

pub fn close_all(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if label.starts_with(PREFIX) {
            let _ = window.destroy();
        }
    }
}
