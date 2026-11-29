fn main() {
    // App commands are allowed only where a capability grants them (capabilities/backend.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "set_secret",
            "save_settings",
            "save_llm",
            "restart_backend",
            "open_data_folder",
        ]),
    ))
    .expect("failed to run tauri-build");
}
