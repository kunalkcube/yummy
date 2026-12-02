fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "desktop_updates_configured",
            "tmdb_request",
            "catalog_request",
            "open_catalog_activation",
            "open_catalog_player",
            "close_catalog_player",
        ]),
    ))
    .expect("Unable to build the Tauri app");
}
