fn main() {
    // GNU windres does not reliably open icon paths containing non-ASCII characters.
    let icon = std::path::PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR")).join("transight.ico");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    std::fs::copy("icons/icon.ico", &icon).expect("Copy Windows application icon");
    tauri_build::try_build(
        tauri_build::Attributes::new().windows_attributes(tauri_build::WindowsAttributes::new().window_icon_path(icon)).app_manifest(
            tauri_build::AppManifest::new().commands(&[

                "native_folder_location",
                "provider_key_status",
                "provider_key_save",
                "provider_key_remove",
                "provider_balance",
                "provider_request",
                "provider_cancel",
                "provider_agent_status",
                "provider_agent_login",
                "provider_agent_logout",
                "provider_agent_open_url",
                "native_close_ready",
                "native_close_finish",
                "native_update_manifest",
                "native_update_open_download",
                "native_files_save_begin",
                "native_files_save_write",
                "native_files_save_finish",
                "native_files_save_abort",
                "native_files_pick_imports",
                "native_files_read_import",
                "native_files_release_import",
                "native_folder_pick",
                "native_folder_private_ids",
                "native_folder_restore",
                "native_folder_remember",
                "native_folder_open_location",
                "native_folder_child",
                "native_folder_list",
                "native_folder_query_records",
                "native_folder_record_head",
                "native_folder_commit_record",
                "native_folder_has_research_files",
                "native_folder_read_begin",
                "native_folder_write_begin",
                "native_folder_write",
                "native_folder_write_finish",
                "native_folder_write_abort",
                "native_folder_remove",
            ]),
        ),
    )
    .expect("Unable to build the native application manifest");
}
