#[cfg(windows)]
mod windows_installer;
use std::sync::{Arc, Mutex};
use tauri::{Manager, State, WebviewWindow};
use transight_account_service::{AccountService, CancellationResult, ServiceError, ServiceResponse, ServiceStatus, StreamOpened, StreamRead};
use transight_file_service::FileService;
use transight_update_service::{RunningRelease, UpdateCheck, UpdateError, UpdateService, UpdateStatus};
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

struct NativeRuntime(Arc<AccountService>);
struct NativeUpdates(Arc<UpdateService>);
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

fn authorize_update(window: &WebviewWindow) -> Result<(), UpdateError> {
    authorize_window(window).map_err(|_| UpdateError::forbidden())
}

#[tauri::command]
fn native_folder_open_location(
    window: WebviewWindow, app: tauri::AppHandle, state: State<'_, FileService>, library_id: String,
) -> Result<(), String> {
    authorize_window(&window).map_err(|_| "此窗口无法打开资料文件夹。".to_owned())?;
    state.with_library_folder(&library_id, |path| {
        app.opener().open_path(path.to_string_lossy().into_owned(), None::<&str>)
            .map_err(|_| transight_file_service::FileError {
                code: "folder_open_failed", message: "无法打开资料文件夹，请检查文件夹位置。",
                operation: None, os_code: None,
            })
    }).map_err(|failure| failure.message.to_owned())
}

#[tauri::command]
fn native_update_status(window: WebviewWindow, state: State<'_, NativeUpdates>) -> Result<UpdateStatus, UpdateError> {
    authorize_update(&window)?;
    Ok(state.0.status())
}

#[tauri::command]
async fn native_update_check(window: WebviewWindow, state: State<'_, NativeUpdates>) -> Result<UpdateCheck, UpdateError> {
    authorize_update(&window)?;
    state.0.check().await
}

#[tauri::command]
fn native_update_open_release(window: WebviewWindow, app: tauri::AppHandle, state: State<'_, NativeUpdates>, check_token: String, confirmed: bool) -> Result<(), UpdateError> {
    authorize_update(&window)?;
    let trusted_url = state.0.confirmed_release_url(&check_token, confirmed)?;
    app.opener().open_url(trusted_url, None::<&str>)
        .map_err(|_| UpdateError {code: "release_page_unavailable", message: "无法打开系统浏览器，请稍后重试。"})
}

#[tauri::command]
async fn native_update_download(window: WebviewWindow, state: State<'_, NativeUpdates>, check_token: String) -> Result<transight_update_service::DownloadStatus, UpdateError> {
    authorize_update(&window)?; state.0.start_download(&check_token)
}
#[tauri::command]
fn native_update_download_status(window: WebviewWindow, state: State<'_, NativeUpdates>, transfer_id: String) -> Result<transight_update_service::DownloadStatus, UpdateError> {
    authorize_update(&window)?; state.0.download_status(&transfer_id)
}
#[tauri::command]
fn native_update_cancel(window: WebviewWindow, state: State<'_, NativeUpdates>, transfer_id: String) -> Result<transight_update_service::DownloadStatus, UpdateError> {
    authorize_update(&window)?; state.0.cancel_download(&transfer_id)
}
#[tauri::command]
fn native_update_prepare_install(window: WebviewWindow, state: State<'_, NativeUpdates>, transfer_id: String) -> Result<transight_update_service::InstallPrepared, UpdateError> {
    authorize_update(&window)?; state.0.prepare_install(&transfer_id)
}
#[tauri::command]
fn native_update_cancel_prepare(window: WebviewWindow, state: State<'_, NativeUpdates>, transfer_id: String, save_barrier_token: String) -> Result<(), UpdateError> {
    authorize_update(&window)?; state.0.cancel_prepare(&transfer_id,&save_barrier_token)
}
#[tauri::command]
async fn native_update_install(window: WebviewWindow, app: tauri::AppHandle, state: State<'_, NativeUpdates>, transfer_id: String, confirmed: bool, saved: bool, save_barrier_token: String) -> Result<transight_update_service::InstallResult, UpdateError> {
    authorize_update(&window)?;
    let updates=Arc::clone(&state.0);let installer_app=app.clone();
    let result=tauri::async_runtime::spawn_blocking(move || {
    #[cfg(target_os="android")]
    let app=installer_app;
    #[cfg(not(target_os="android"))]
    let _=installer_app;
    updates.install_with(&transfer_id, confirmed, saved, &save_barrier_token, |path, artifact, expected_version| {
        let kind=artifact.installer_type.as_deref().ok_or(UpdateError {code:"unsupported_installer",message:"安装器类型无效。"})?;
        #[cfg(windows)] {
            let _=expected_version;
            windows_installer::launch(path,kind)
        }
        #[cfg(target_os="android")] {
            if kind!="apk" {return Err(UpdateError {code:"unsupported_installer",message:"Only verified APK updates are supported."});}
            transight_update_installer::install(&app,transight_update_installer::InstallRequest {path:path.to_string_lossy().into_owned(),app_id:app.config().identifier.clone(),sha256:artifact.sha256.clone(),size_bytes:artifact.size_bytes,expected_version:expected_version.into()})
                .map_err(|_|UpdateError {code:"android_install_rejected",message:"Android rejected package identity, signing certificate, permissions, or installation handoff."})
        }
        #[cfg(not(any(windows,target_os="android")))] { let _=(path,kind);Err(UpdateError { code: "unsupported_platform", message: "System installation is unavailable on this platform." }) }
    })
    }).await.map_err(|_|UpdateError {code:"installer_task_failed",message:"安装准备任务失败，请重试。"})??;
    // The UI has completed its save barrier and frozen editing. Exit only after
    // the system accepted the installer process; never claim installation success.
    #[cfg(windows)]
    app.exit(0);
    Ok(result)
}

fn authorize_window(window: &WebviewWindow) -> Result<(), ServiceError> {
    if window.label() != "main" { return Err(ServiceError::forbidden()); }
    let url = window.url().map_err(|_| ServiceError::forbidden())?;
    let bundled = (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost") && url.port().is_none());
    let local_dev = cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(1420);
    if (!bundled && !local_dev) || !url.username().is_empty() || url.password().is_some() { return Err(ServiceError::forbidden()); }
    Ok(())
}

#[tauri::command]
fn account_service_status(window: WebviewWindow, state: State<'_, NativeRuntime>) -> Result<ServiceStatus, ServiceError> {
    authorize_window(&window)?;
    Ok(state.0.status())
}

#[tauri::command]
fn account_service_clear_local_session(window: WebviewWindow, state: State<'_, NativeRuntime>) -> Result<bool, ServiceError> {
    authorize_window(&window)?;
    state.0.clear_local_session()
}

#[tauri::command]
async fn account_service_request(window: WebviewWindow, state: State<'_, NativeRuntime>, path: String, method: String, body: Option<String>, request_id: String) -> Result<ServiceResponse, ServiceError> {
    let body = body.map(Zeroizing::new);
    authorize_window(&window)?;
    let service = Arc::clone(&state.0);
    Ok(service.request(path, method, body, request_id).await)
}

#[tauri::command]
fn account_service_cancel(window: WebviewWindow, state: State<'_, NativeRuntime>, request_id: String) -> Result<CancellationResult, ServiceError> {
    authorize_window(&window)?;
    state.0.cancel(&request_id)
}

#[tauri::command]
async fn account_service_stream_open(window:WebviewWindow,state:State<'_,NativeRuntime>,path:String,method:String,body:Option<String>,request_id:String)->Result<StreamOpened,ServiceError>{
    let body=body.map(Zeroizing::new);
    authorize_window(&window)?;
    let service=Arc::clone(&state.0);
    service.stream_open(path,method,body,request_id).await
}

#[tauri::command]
async fn account_service_stream_read(window:WebviewWindow,state:State<'_,NativeRuntime>,request_id:String)->Result<StreamRead,ServiceError>{
    authorize_window(&window)?;
    let service=Arc::clone(&state.0);
    service.stream_read(request_id).await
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
        .plugin(transight_update_installer::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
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
            // No default Site URL, no replacement local business identity.
            let service = AccountService::new(option_env!("TRANSIGHT_ACCOUNT_ORIGIN"), cfg!(debug_assertions))
                .or_else(|_| AccountService::new(None, false))
                .map_err(|_| std::io::Error::other("账号服务桥无法初始化。"))?;
            app.manage(NativeRuntime(Arc::new(service)));
            // Test helpers use a private runtime directory so synthetic update
            // receipts and file transfers never share the user's installed App.
            let runtime_root = if cfg!(debug_assertions) {
                std::env::var_os("TRANSIGHT_NATIVE_TEST_RUNTIME_DIR").map(std::path::PathBuf::from)
            } else { None }.unwrap_or(app.path().app_data_dir()?);
            let files = match FileService::new(runtime_root.join("cache/native-backup-transfer")) {
                Ok(files) => files,
                Err(error) if error.code == "profile_busy" => {
                    use tauri_plugin_dialog::DialogExt;
                    let handle = app.handle().clone();
                    app.dialog().message(error.message).title("Transight 已在运行").show(move |_| handle.exit(0));
                    return Ok(());
                }
                Err(error) => return Err(std::io::Error::other(error.message).into()),
            };
            app.manage(files);
            let running = RunningRelease {
                version: app.package_info().version.to_string(),
                app_id: app.config().identifier.clone(),
                platform: format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
                channel: "stable".into(), data_version: 1,
            };
            let updates = UpdateService::new(running.clone(), option_env!("TRANSIGHT_UPDATE_MANIFEST_URL"),
                option_env!("TRANSIGHT_UPDATE_PUBLIC_KEY"), option_env!("TRANSIGHT_UPDATE_RELEASE_ORIGIN"),
                runtime_root.join("update-trust"), cfg!(debug_assertions))
                .or_else(|_| UpdateService::new(running, None, None, None, runtime_root.join("update-trust"), false))
                .map_err(|_| std::io::Error::other("版本检查无法初始化。"))?;
            app.manage(NativeUpdates(Arc::new(updates)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![account_service_status, account_service_clear_local_session, account_service_request, account_service_cancel,
            account_service_stream_open, account_service_stream_read,
            native_close_ready, native_close_finish,
            native_update_status, native_update_check, native_update_open_release,
            native_update_download, native_update_download_status, native_update_cancel, native_update_prepare_install, native_update_cancel_prepare, native_update_install,
            transight_file_service::native_files_save_begin, transight_file_service::native_files_save_write,
            transight_file_service::native_files_save_finish, transight_file_service::native_files_save_abort,
            transight_file_service::native_files_pick_imports, transight_file_service::native_files_read_import,
            transight_file_service::native_files_release_import,
            transight_file_service::folder::native_folder_pick,
            transight_file_service::folder::native_folder_restore,
            transight_file_service::folder::native_folder_remember,
            native_folder_open_location,
            transight_file_service::folder::native_folder_child,
            transight_file_service::folder::native_folder_list,
            transight_file_service::folder::native_folder_read_begin,
            transight_file_service::folder::native_folder_write_begin,
            transight_file_service::folder::native_folder_write,
            transight_file_service::folder::native_folder_write_finish,
            transight_file_service::folder::native_folder_write_abort,
            transight_file_service::folder::native_folder_remove])
        .run(tauri::generate_context!())
        .expect("Transight native application failed to start");
}
