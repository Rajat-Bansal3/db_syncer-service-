#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::get_local_columns,
            commands::fetch_remote_fields,
            commands::save_config,
            commands::install_and_start_service
        ])
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_dialog::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
