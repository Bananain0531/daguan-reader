use tauri::{ipc::Channel, AppHandle, WebviewWindow};
use transight_provider_service::{self as provider, CompletionRequest, ProviderError, ProviderEvent};
use zeroize::Zeroizing;

fn authorize(window: &WebviewWindow) -> Result<(), ProviderError> {
    crate::authorize_window(window).map_err(|_| ProviderError::Forbidden)
}

#[cfg(all(feature = "zhidu-public", feature = "zhidu-edition"))]
compile_error!("Public and preset editions must be built separately.");

#[cfg(feature = "zhidu-public")]
fn edition_key(_app: &AppHandle, _enabled: Option<bool>) -> Option<Zeroizing<Vec<u8>>> {
    None
}

#[cfg(not(feature = "zhidu-public"))]
fn edition_key(_app: &AppHandle, enabled: Option<bool>) -> Option<Zeroizing<Vec<u8>>> {
    if enabled != Some(true) { return None; }
    #[cfg(feature = "zhidu-edition")]
    {
        let key = include_bytes!(env!("DAGUAN_ZHIDU_PRESET_PATH"));
        return Some(Zeroizing::new(key.to_vec()));
    }
    #[cfg(not(feature = "zhidu-edition"))]
    return legacy_edition_key(_app);
}

#[cfg(not(any(feature = "zhidu-public", feature = "zhidu-edition")))]
fn legacy_edition_key(app: &AppHandle) -> Option<Zeroizing<Vec<u8>>> {
    let asset = app.asset_resolver().get("huacan-ai.preset".into())?;
    let key = std::str::from_utf8(asset.bytes()).ok()?.strip_prefix("Daguan-Huacan-2\n")?;
    let token = key.strip_prefix("sk-")?;
    if token.len() != 32 || !token.bytes().all(|b| b.is_ascii_hexdigit()) { return None; }
    Some(Zeroizing::new(key.as_bytes().to_vec()))
}

#[tauri::command]
pub async fn provider_key_status(window: WebviewWindow, app: AppHandle, use_edition_preset: Option<bool>, profile: Option<String>) -> Result<bool, ProviderError> {
    authorize(&window)?;
    let app_id = provider::profile_target(&app.config().identifier,profile.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || Ok(provider::key_status(&app_id)? || (profile.as_deref().unwrap_or("deepseek")=="deepseek" && edition_key(&app, use_edition_preset).is_some())))
        .await.map_err(|_| ProviderError::CredentialStore)?
}

#[tauri::command]
pub async fn provider_balance(
    window: WebviewWindow,
    app: AppHandle,
    use_edition_preset: Option<bool>,
) -> Result<provider::AccountBalance, ProviderError> {
    authorize(&window)?;
    let preset = edition_key(&app, use_edition_preset);
    provider::account_balance(&app.config().identifier, preset).await
}

#[tauri::command]
pub async fn provider_key_save(window: WebviewWindow, app: AppHandle, key: String, profile: Option<String>) -> Result<(), ProviderError> {
    let key = Zeroizing::new(key);
    authorize(&window)?;
    let app_id = provider::profile_target(&app.config().identifier,profile.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || provider::key_save(&app_id, key))
        .await.map_err(|_| ProviderError::CredentialStore)?
}

#[tauri::command]
pub async fn provider_key_remove(window: WebviewWindow, app: AppHandle, profile: Option<String>) -> Result<(), ProviderError> {
    authorize(&window)?;
    let app_id = provider::profile_target(&app.config().identifier,profile.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || provider::key_remove(&app_id))
        .await.map_err(|_| ProviderError::CredentialStore)?
}

#[tauri::command]
pub async fn provider_request(
    window: WebviewWindow,
    app: AppHandle,
    request_id: String,
    body: CompletionRequest,
    use_edition_preset: Option<bool>,
    on_event: Channel<ProviderEvent>,
) -> Result<(), ProviderError> {
    authorize(&window)?;
    let preset = edition_key(&app, use_edition_preset);
    let result = provider::request(&app.config().identifier, request_id, body, preset, |event| {
        on_event.send(event).map_err(|_| ProviderError::Cancelled)
    }).await;
    on_event.send(ProviderEvent::Finished { error: result.err() }).map_err(|_| ProviderError::Cancelled)
}

#[tauri::command]
pub fn provider_cancel(window: WebviewWindow, request_id: String) -> Result<(), ProviderError> {
    authorize(&window)?;
    provider::cancel(&request_id);
    Ok(())
}

#[tauri::command]
pub async fn provider_agent_status(window: WebviewWindow, app: AppHandle, kind:String,model:Option<String>)->Result<provider::AgentStatus,ProviderError>{
    authorize(&window)?;provider::agent_status(&app.config().identifier,&kind,model.as_deref()).await
}
#[tauri::command]
pub async fn provider_agent_logout(window: WebviewWindow, app: AppHandle, kind:String)->Result<(),ProviderError>{
    authorize(&window)?;provider::agent_logout(&app.config().identifier,&kind).await
}
#[tauri::command]
pub async fn provider_agent_login(window: WebviewWindow, app: AppHandle, kind:String, request_id:String, on_event:Channel<provider::LoginEvent>)->Result<(),ProviderError>{
    authorize(&window)?;
    let result=provider::agent_login(&app.config().identifier,&kind,request_id,|event|on_event.send(event).map_err(|_|ProviderError::Cancelled)).await;
    on_event.send(provider::LoginEvent::Finished{error:result.err()}).map_err(|_|ProviderError::Cancelled)
}
#[tauri::command]
pub fn provider_agent_open_url(window: WebviewWindow, app: AppHandle, kind:String, url:String)->Result<(),ProviderError>{
    use tauri_plugin_opener::OpenerExt;
    authorize(&window)?;
    let install=matches!((kind.as_str(),url.as_str()),("codex","https://developers.openai.com/codex/cli/")|("kimi","https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started.html"));
    if !install&&!provider::valid_login_url(&kind,&url){return Err(ProviderError::InvalidRequest)}
    app.opener().open_url(url,None::<&str>).map_err(|_|ProviderError::Unavailable)
}


#[tauri::command]
pub async fn provider_web_request(window: WebviewWindow, request_id: String, body: provider::WebRequest) -> Result<provider::WebResult, ProviderError> {
    authorize(&window)?;
    provider::web_request(request_id, body).await
}
