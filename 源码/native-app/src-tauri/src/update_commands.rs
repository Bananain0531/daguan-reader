use reqwest::{redirect::Policy, Url};
use std::time::Duration;
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use transight_provider_service::https_client_builder;

const MAX_MANIFEST_BYTES: usize = 32 * 1024;
const MAX_REDIRECTS: usize = 5;

fn is_https_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
}

fn parse_https_url(value: &str) -> Result<Url, String> {
    Url::parse(value)
        .ok()
        .filter(is_https_url)
        .ok_or_else(|| "请输入有效的 HTTPS 地址，地址中不能包含账号或密码。".to_owned())
}

#[tauri::command]
pub async fn native_update_manifest(window: WebviewWindow, url: String) -> Result<String, String> {
    crate::authorize_window(&window)?;
    let url = parse_https_url(&url)?;
    let client = https_client_builder()
        .timeout(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(5))
        .referer(false)
        .retry(reqwest::retry::never())
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() > MAX_REDIRECTS || !is_https_url(attempt.url()) {
                attempt.error("invalid release manifest redirect")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|_| "无法初始化更新检查。".to_owned())?;
    let mut response = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|_| "无法连接更新源，请检查网络和地址。".to_owned())?;
    if !response.status().is_success() {
        return Err(format!("更新源返回 HTTP {}。", response.status().as_u16()));
    }
    let oversized = || "更新清单超过 32 KB。".to_owned();
    if response.content_length().is_some_and(|size| size > MAX_MANIFEST_BYTES as u64) {
        return Err(oversized());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "无法读取更新清单，请稍后重试。".to_owned())?
    {
        if chunk.len() > MAX_MANIFEST_BYTES - body.len() {
            return Err(oversized());
        }
        body.extend_from_slice(&chunk);
    }
    String::from_utf8(body).map_err(|_| "更新清单必须使用 UTF-8 编码。".to_owned())
}

#[tauri::command]
pub async fn native_update_open_download(
    window: WebviewWindow,
    app: AppHandle,
    url: String,
) -> Result<(), String> {
    crate::authorize_window(&window)?;
    let url = parse_https_url(&url)?;
    let extension = if cfg!(target_os = "windows") {
        ".exe"
    } else if cfg!(target_os = "android") {
        ".apk"
    } else {
        return Err("当前平台没有可用的安装包。".to_owned());
    };
    if !url.path().to_ascii_lowercase().ends_with(extension) {
        return Err(format!("当前平台需要 {extension} 安装包下载地址。"));
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        app.opener().open_url(url.as_str(), None::<&str>)
    })
    .await;
    match result {
        Ok(Ok(())) => Ok(()),
        _ => Err("无法打开安装包下载链接。".to_owned()),
    }
}
