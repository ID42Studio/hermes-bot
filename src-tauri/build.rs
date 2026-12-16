fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "credentials_status",
            "credentials_save",
            "credentials_clear",
            "gateway_connect",
            "gateway_disconnect",
            "gateway_send",
            "profile_rename",
            "gateway_fetch_file",
            "gateway_list_cron",
            "gateway_http",
            "gateway_upload_file",
            "gateway_upload_image",
            "pick_files",
            "pick_folder",
            "save_download",
            "preview_put",
            "debug_status",
            "debug_set",
            "move_task_to_back",
            "tray_set_menu",
            "tray_set_activity",
        ]),
    ))
    .expect("failed to run tauri-build");
}
