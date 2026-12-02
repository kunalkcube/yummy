mod catalog_window;
mod network;

use tauri::Manager;

#[tauri::command]
fn desktop_updates_configured(app: tauri::AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .manage(network::Network::new().expect("Unable to initialize desktop networking"))
        .invoke_handler(tauri::generate_handler![
            desktop_updates_configured,
            network::tmdb_request,
            network::catalog_request,
            network::open_catalog_activation,
            catalog_window::open_catalog_player,
            catalog_window::close_catalog_player,
        ])
        .register_asynchronous_uri_scheme_protocol("tmdb-art", |context, request, responder| {
            if context.webview_label() != "main" || request.method() != tauri::http::Method::GET {
                responder.respond(
                    tauri::http::Response::builder()
                        .status(403)
                        .body(Vec::<u8>::new())
                        .unwrap(),
                );
                return;
            }
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<network::Network>();
                responder.respond(network::artwork_response(&state, request.uri()).await);
            });
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                let app = window.app_handle().clone();
                tauri::async_runtime::spawn(async move { catalog_window::close_all(&app) });
            }
        })
        .setup(|app| {
            if desktop_updates_configured(app.handle().clone()) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
