mod provider_commands;
mod update_commands;
use std::sync::Mutex;
use tauri::{Manager, State, WebviewWindow};
use transight_file_service::FileService;
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
struct CloseState { ready: bool, authorized: bool, sequence: u64, pending: Option<u64> }
#[derive(Default)]
struct NativeClose(Mutex<CloseState>);

#[tauri::command]
fn native_close_ready(window: WebviewWindow, state: State<'_, NativeClose>) -> Result<(), String> {
    authorize_window(&window).map_err(|_| "此窗口不能注册本机保存。".to_owned())?;
    state.0.lock().map_err(|_| "关闭状态暂不可用。".to_owned())?.ready = true;
    Ok(())
}

#[tauri::command]
fn native_close_finish(window: WebviewWindow, state: State<'_, NativeClose>, request_id: u64, saved: bool) -> Result<(), String> {
    authorize_window(&window).map_err(|_| "此窗口不能结束本机保存。".to_owned())?;
    let mut close = state.0.lock().map_err(|_| "关闭状态暂不可用。".to_owned())?;
    if close.pending != Some(request_id) { return Err("关闭请求已失效，请重新关闭窗口。".into()); }
    close.pending = None;
    if !saved { return Ok(()); }
    close.authorized = true;
    drop(close);
    if window.close().is_err() {
        if let Ok(mut close) = state.0.lock() { close.authorized = false; }
        return Err("无法关闭窗口，请重试。".into());
    }
    Ok(())
}

#[tauri::command]
async fn native_folder_open_location(
    window: WebviewWindow, app: tauri::AppHandle, library_id: String,
) -> Result<(), String> {
    authorize_window(&window).map_err(|_| "此窗口无法打开资料文件夹。".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut location = String::new();
        app.state::<FileService>().with_library_folder(&library_id, |path| {
            location = path.to_string_lossy().into_owned();
            Ok(())
        }).map_err(|failure| failure.message.to_owned())?;
        app.opener().open_path(location, None::<&str>)
            .map_err(|_| "无法打开资料文件夹，请检查文件夹位置。".to_owned())
    }).await.map_err(|_| "无法打开资料文件夹，请稍后重试。".to_owned())?
}

fn authorize_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" { return Err("此窗口不能调用本机功能。".to_owned()); }
    let url = window.url().map_err(|_| "此窗口不能调用本机功能。".to_owned())?;
    let bundled = (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost") && url.port().is_none());
    let local_dev = cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(1420);
    if (!bundled && !local_dev) || !url.username().is_empty() || url.password().is_some() { return Err("此窗口不能调用本机功能。".to_owned()); }
    Ok(())
}

// An explicit harmless Windows export prevents GNU DLL auto-export of every
// Rust symbol (which can exceed the 16-bit export ordinal limit).
#[cfg(windows)]
#[no_mangle]
pub extern "C" fn transight_native_abi_version() -> u32 { 1 }

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(NativeClose::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_provider_credentials::init())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" { return; }
                let Some(state) = window.try_state::<NativeClose>() else { return; };
                let Ok(mut close) = state.0.lock() else { api.prevent_close(); return; };
                if close.authorized { close.authorized = false; return; }
                if !close.ready { return; }
                api.prevent_close();
                if close.pending.is_some() { return; }
                close.sequence = close.sequence.saturating_add(1);
                let request_id = close.sequence;
                close.pending = Some(request_id);
                drop(close);
                if let Some(view) = window.get_webview_window("main") {
                    // The only interpolated value is our own integer, never user text.
                    let script = format!("window.dispatchEvent(new CustomEvent('transight:native-close-requested',{{detail:{{requestId:{request_id}}}}}));");
                    if view.eval(&script).is_err() {
                        if let Ok(mut close) = state.0.lock() { close.pending = None; }
                    }
                }
            }
        })
        .setup(|app| {
            let runtime_root = if cfg!(debug_assertions) {
                std::env::var_os("TRANSIGHT_NATIVE_TEST_RUNTIME_DIR").map(std::path::PathBuf::from)
            } else { None }.unwrap_or(app.path().app_data_dir()?);
            // Android may return its OS-managed app directory through an alias
            // such as /data/data. Resolve only that trusted root before adding
            // our children; FileService still rejects links anywhere below it.
            #[cfg(target_os = "android")]
            let runtime_root = std::fs::canonicalize(runtime_root)?;
            let files = match FileService::new(runtime_root.join("cache/native-backup-transfer")) {
                Ok(files) => files,
                Err(error) if error.code == "profile_busy" => {
                    use tauri_plugin_dialog::DialogExt;
                    let handle = app.handle().clone();
                    app.dialog().message(error.message).title(format!("{}已在运行", app.config().product_name.as_deref().unwrap_or("大观阅读器"))).show(move |_| handle.exit(0));
                    return Ok(());
                }
                Err(error) => return Err(std::io::Error::other(error.message).into()),
            };
            app.manage(files);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![native_close_ready, native_close_finish,
            update_commands::native_update_manifest, update_commands::native_update_open_download,
            provider_commands::provider_key_status, provider_commands::provider_key_save, provider_commands::provider_key_remove, provider_commands::provider_balance, provider_commands::provider_request, provider_commands::provider_cancel, provider_commands::provider_web_request,
            provider_commands::provider_agent_status, provider_commands::provider_agent_login, provider_commands::provider_agent_logout, provider_commands::provider_agent_open_url,
            transight_file_service::native_files_save_begin, transight_file_service::native_files_save_write,
            transight_file_service::native_files_save_finish, transight_file_service::native_files_save_abort,
            transight_file_service::native_files_pick_imports, transight_file_service::native_files_read_import,
            transight_file_service::native_files_release_import,
            transight_file_service::folder::native_folder_pick,
            transight_file_service::folder::native_folder_private_ids,
            transight_file_service::folder::native_folder_location,
            transight_file_service::folder::native_folder_restore,
            transight_file_service::folder::native_folder_remember,
            native_folder_open_location,
            transight_file_service::folder::native_folder_child,
            transight_file_service::folder::native_folder_list,
            transight_file_service::folder::native_folder_query_records,
            transight_file_service::folder::native_folder_has_research_files,
            transight_file_service::folder::native_folder_read_begin,
            transight_file_service::folder::native_folder_write_begin,
            transight_file_service::folder::native_folder_write,
            transight_file_service::folder::native_folder_write_finish,
            transight_file_service::folder::native_folder_write_abort,
            transight_file_service::folder::native_folder_remove])
        .run(tauri::generate_context!())
        .expect("大观阅读器无法启动");
}
