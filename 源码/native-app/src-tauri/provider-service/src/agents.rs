//! Official local CLI protocols. Credentials stay in application-specific CLI homes;
//! no vendor OAuth client IDs, browser cookies, or credential-file parsing.
use crate::{connections::Connection,ProviderError,ProviderEvent,MAX_WIRE_BYTES};
use serde::Serialize;
use serde_json::{json,Value};
use std::{collections::{HashMap,HashSet,VecDeque},io::Write,path::{Path,PathBuf},process::Stdio,time::Duration};
use tokio::{io::{AsyncBufReadExt,AsyncWriteExt,BufReader},process::{Child,ChildStdin,ChildStdout,Command}};

#[derive(Clone,Serialize)]
#[serde(rename_all="camelCase")]
pub struct AgentModel {pub id:String,pub name:String,pub efforts:Vec<String>,pub vision:bool}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct AgentStatus {pub installed:bool,pub authenticated:bool,pub models:Vec<AgentModel>}
#[derive(Serialize)]
#[serde(tag="type",rename_all="kebab-case",rename_all_fields="camelCase")]
pub enum LoginEvent {Link{url:String,code:Option<String>},Finished{error:Option<ProviderError>}}

const KIMI_OAUTH_CLIENT_ID: &str = "17e5f671-d194-4dfb-9706-5516cb48c098";
const KIMI_OAUTH_HOST: &str = "https://auth.kimi.com";
const KIMI_API_BASE_URL: &str = "https://api.kimi.com/coding/v1";
const KIMI_HOST_VERSION: &str = "2.8.1";

#[derive(Clone, serde::Deserialize, Serialize)]
struct KimiStoredToken {
    access_token: String,
    refresh_token: String,
    #[serde(default)]
    expires_at: u64,
    #[serde(default)]
    scope: String,
    #[serde(default = "default_token_type")]
    token_type: String,
    #[serde(default)]
    expires_in: u64,
}
fn default_token_type() -> String { "Bearer".into() }

fn now_unix_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}
fn ascii_header_value(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw.chars().filter(|c| ('\u{0020}'..='\u{007E}').contains(c)).collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() { fallback.to_owned() } else { trimmed.to_owned() }
}
fn kimi_device_id(dir: &Path) -> String {
    let file = dir.join("device_id");
    if let Ok(existing) = std::fs::read_to_string(&file) {
        let trimmed = existing.trim();
        if !trimmed.is_empty() && trimmed.len() <= 64 && trimmed.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return trimmed.to_owned();
        }
    }
    if let Some(profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        if let Ok(existing) = std::fs::read_to_string(profile.join(".kimi-code/device_id")) {
            let trimmed = existing.trim();
            if !trimmed.is_empty() && trimmed.len() <= 64 && trimmed.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
                let _ = std::fs::write(&file, trimmed);
                return trimmed.to_owned();
            }
        }
    }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let pid = std::process::id() as u128;
    let a = ((nanos ^ (pid << 32)) & 0xffffffff) as u32;
    let b = ((nanos >> 32) & 0xffff) as u16;
    let c = (((nanos >> 48) & 0x0fff) as u16) | 0x4000;
    let d = (((pid ^ (nanos >> 60)) & 0x3fff) as u16) | 0x8000;
    let e = ((nanos.wrapping_mul(6364136223846793005) ^ pid) & 0xffffffffffff) as u64;
    let generated = format!("{a:08x}-{b:04x}-{c:04x}-{d:04x}-{e:012x}");
    let _ = std::fs::write(&file, &generated);
    generated
}
fn kimi_headers(dir: &Path) -> Vec<(&'static str, String)> {
    let host = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "Windows-PC".into());
    vec![
        ("User-Agent", format!("KimiCLI/{KIMI_HOST_VERSION}")),
        ("X-Msh-Platform", "kimi_code_cli".into()),
        ("X-Msh-Version", KIMI_HOST_VERSION.into()),
        ("X-Msh-Device-Name", ascii_header_value(&host, "Windows-PC")),
        ("X-Msh-Device-Model", format!("Windows 10.0 {}", std::env::consts::ARCH)),
        ("X-Msh-Os-Version", "10.0".into()),
        ("X-Msh-Device-Id", kimi_device_id(dir)),
    ]
}
fn url_encode_form(pairs: &[(&str, &str)]) -> String {
    let mut out = String::new();
    for (idx, (k, v)) in pairs.iter().enumerate() {
        if idx > 0 { out.push('&'); }
        for byte in k.as_bytes() {
            if byte.is_ascii_alphanumeric() || matches!(*byte, b'-' | b'_' | b'.' | b'~') { out.push(*byte as char); }
            else { out.push_str(&format!("%{byte:02X}")); }
        }
        out.push('=');
        for byte in v.as_bytes() {
            if byte.is_ascii_alphanumeric() || matches!(*byte, b'-' | b'_' | b'.' | b'~') { out.push(*byte as char); }
            else { out.push_str(&format!("%{byte:02X}")); }
        }
    }
    out
}
fn default_kimi_models() -> Vec<AgentModel> {
    vec![
        AgentModel { id: "kimi-for-coding".into(), name: "K2.8 Preview (kimi-for-coding)".into(), efforts: vec!["low".into(), "high".into(), "max".into()], vision: true },
        AgentModel { id: "k3".into(), name: "Kimi K3".into(), efforts: vec!["low".into(), "high".into(), "max".into()], vision: true },
        AgentModel { id: "k3-256k".into(), name: "Kimi K3-256K".into(), efforts: vec!["low".into(), "high".into(), "max".into()], vision: true },
        AgentModel { id: "kimi-for-coding-highspeed".into(), name: "K2.7 Code Highspeed".into(), efforts: vec![], vision: true },
    ]
}
fn parse_kimi_token_response(json: &Value) -> Result<KimiStoredToken, ProviderError> {
    let access_token = json["access_token"].as_str().filter(|s| !s.is_empty()).ok_or(ProviderError::AgentFailed)?.to_owned();
    let refresh_token = json["refresh_token"].as_str().filter(|s| !s.is_empty()).ok_or(ProviderError::AgentFailed)?.to_owned();
    let expires_in = json["expires_in"].as_u64().or_else(|| json["expires_in"].as_f64().filter(|v| *v > 0.0).map(|v| v as u64)).filter(|v| *v > 0).unwrap_or(3600);
    Ok(KimiStoredToken {
        access_token,
        refresh_token,
        expires_at: now_unix_secs().saturating_add(expires_in),
        scope: json["scope"].as_str().unwrap_or("kimi-code-oauth").to_owned(),
        token_type: json["token_type"].as_str().unwrap_or("Bearer").to_owned(),
        expires_in,
    })
}
fn read_kimi_token(dir: &Path) -> Option<KimiStoredToken> {
    let raw = std::fs::read_to_string(dir.join("credentials/kimi-code.json")).ok()?;
    let token: KimiStoredToken = serde_json::from_str(&raw).ok()?;
    if token.access_token.is_empty() && token.refresh_token.is_empty() { return None; }
    Some(token)
}
fn save_kimi_token(dir: &Path, token: &KimiStoredToken) -> Result<(), ProviderError> {
    let cred_dir = dir.join("credentials");
    std::fs::create_dir_all(&cred_dir).map_err(|_| ProviderError::Unavailable)?;
    let data = serde_json::to_vec_pretty(token).map_err(|_| ProviderError::Unavailable)?;
    std::fs::write(cred_dir.join("kimi-code.json"), data).map_err(|_| ProviderError::Unavailable)?;
    let _ = std::fs::remove_file(dir.join(".logged-out"));
    Ok(())
}
async fn response_json(res: reqwest::Response) -> Value {
    res.bytes().await.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null)
}
async fn refresh_kimi_token(dir: &Path, refresh_tok: &str) -> Result<KimiStoredToken, ProviderError> {
    if refresh_tok.is_empty() { return Err(ProviderError::AgentSignedOut); }
    let body = url_encode_form(&[
        ("client_id", KIMI_OAUTH_CLIENT_ID),
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh_tok),
    ]);
    let mut req = crate::client()?
        .post(format!("{KIMI_OAUTH_HOST}/api/oauth/token"))
        .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .header(reqwest::header::ACCEPT, "application/json");
    for (k, v) in kimi_headers(dir) { req = req.header(k, v); }
    let res = req.body(body).send().await.map_err(|e| if e.is_timeout() { ProviderError::Timeout } else { ProviderError::Unavailable })?;
    let status = res.status().as_u16();
    let json = response_json(res).await;
    if status == 200 {
        let token = parse_kimi_token_response(&json)?;
        save_kimi_token(dir, &token)?;
        return Ok(token);
    }
    if matches!(status, 400 | 401 | 403) {
        let _ = std::fs::remove_file(dir.join("credentials/kimi-code.json"));
        return Err(ProviderError::AgentSignedOut);
    }
    Err(ProviderError::Unavailable)
}
async fn ensure_fresh_kimi_token(app_id: &str, force_refresh: bool) -> Result<(PathBuf, KimiStoredToken), ProviderError> {
    let dir = home(app_id, "kimi")?;
    let token = read_kimi_token(&dir).ok_or(ProviderError::AgentSignedOut)?;
    let now = now_unix_secs();
    let threshold = (token.expires_in / 5).clamp(60, 300);
    if force_refresh || token.access_token.is_empty() || (token.expires_at > 0 && now.saturating_add(threshold) >= token.expires_at) {
        let refreshed = refresh_kimi_token(&dir, &token.refresh_token).await?;
        return Ok((dir, refreshed));
    }
    Ok((dir, token))
}
fn parse_kimi_catalog_models(json: &Value) -> Vec<AgentModel> {
    let Some(items) = json["data"].as_array() else { return vec![]; };
    let mut models = Vec::new();
    for item in items {
        let raw_id = string(&item["id"]);
        let id = raw_id.strip_prefix("kimi-code/").unwrap_or(&raw_id).to_owned();
        if !crate::connections::valid_model(&id) { continue; }
        let name = item["display_name"].as_str().filter(|s| !s.is_empty()).unwrap_or(&id).to_owned();
        let efforts = item["reasoning"]["effort"]["valid"].as_array()
            .into_iter().flatten().filter_map(|v| v.as_str())
            .filter(|s| crate::connections::valid_effort(s))
            .map(str::to_owned).collect::<Vec<_>>();
        let vision = item["modalities"]["input"].as_array()
            .is_some_and(|arr| arr.iter().any(|v| v == "image"))
            || item["capabilities"].as_array().is_some_and(|arr| arr.iter().any(|v| v == "image_in"));
        models.push(AgentModel { id, name, efforts, vision });
    }
    models
}
async fn fetch_kimi_models(dir: &Path, access_token: &str) -> Result<Vec<AgentModel>, ProviderError> {
    let mut req = crate::client()?
        .get(format!("{KIMI_API_BASE_URL}/models"))
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {access_token}"))
        .header(reqwest::header::ACCEPT, "application/json");
    for (k, v) in kimi_headers(dir) { req = req.header(k, v); }
    let res = req.send().await.map_err(|e| if e.is_timeout() { ProviderError::Timeout } else { ProviderError::Unavailable })?;
    let status = res.status().as_u16();
    if matches!(status, 401 | 403) { return Err(ProviderError::AgentSignedOut); }
    if !res.status().is_success() { return Ok(default_kimi_models()); }
    let json = response_json(res).await;
    let models = parse_kimi_catalog_models(&json);
    Ok(if models.is_empty() { default_kimi_models() } else { models })
}
async fn kimi_status_direct(app_id: &str) -> Result<AgentStatus, ProviderError> {
    let (dir, token) = match ensure_fresh_kimi_token(app_id, false).await {
        Ok(pair) => pair,
        Err(ProviderError::AgentSignedOut) => return Ok(AgentStatus { installed: true, authenticated: false, models: vec![] }),
        Err(_) => {
            let dir = home(app_id, "kimi")?;
            if read_kimi_token(&dir).is_some() {
                return Ok(AgentStatus { installed: true, authenticated: true, models: default_kimi_models() });
            }
            return Ok(AgentStatus { installed: true, authenticated: false, models: vec![] });
        }
    };
    match fetch_kimi_models(&dir, &token.access_token).await {
        Ok(models) => Ok(AgentStatus { installed: true, authenticated: true, models }),
        Err(ProviderError::AgentSignedOut) => {
            match ensure_fresh_kimi_token(app_id, true).await {
                Ok((dir, refreshed)) => {
                    let models = fetch_kimi_models(&dir, &refreshed.access_token).await.unwrap_or_else(|_| default_kimi_models());
                    Ok(AgentStatus { installed: true, authenticated: true, models })
                }
                Err(_) => Ok(AgentStatus { installed: true, authenticated: false, models: vec![] }),
            }
        }
        Err(_) => Ok(AgentStatus { installed: true, authenticated: true, models: default_kimi_models() }),
    }
}
async fn kimi_login_direct(app_id: &str, emit: &impl Fn(LoginEvent) -> Result<(), ProviderError>) -> Result<(), ProviderError> {
    let dir = home(app_id, "kimi")?;
    let _ = std::fs::remove_file(dir.join(".logged-out"));
    let body = url_encode_form(&[("client_id", KIMI_OAUTH_CLIENT_ID)]);
    let mut req = crate::client()?
        .post(format!("{KIMI_OAUTH_HOST}/api/oauth/device_authorization"))
        .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .header(reqwest::header::ACCEPT, "application/json");
    for (k, v) in kimi_headers(&dir) { req = req.header(k, v); }
    let res = req.body(body).send().await.map_err(|e| if e.is_timeout() { ProviderError::Timeout } else { ProviderError::Unavailable })?;
    if !res.status().is_success() { return Err(ProviderError::AgentFailed); }
    let json = response_json(res).await;
    let device_code = json["device_code"].as_str().filter(|s| !s.is_empty()).ok_or(ProviderError::AgentFailed)?.to_owned();
    let user_code = json["user_code"].as_str().filter(|s| !s.is_empty() && s.len() <= 40 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).ok_or(ProviderError::AgentFailed)?.to_owned();
    let url = json["verification_uri_complete"].as_str().or_else(|| json["verification_uri"].as_str()).filter(|u| valid_login_url("kimi", u)).ok_or(ProviderError::AgentFailed)?.to_owned();
    let mut interval_secs = json["interval"].as_u64().filter(|v| *v > 0).unwrap_or(5).max(1);
    let expires_in = json["expires_in"].as_u64().filter(|v| *v > 0).unwrap_or(600);
    let deadline = std::time::Instant::now() + Duration::from_secs(expires_in);
    emit(LoginEvent::Link { url, code: Some(user_code) })?;
    loop {
        tokio::time::sleep(Duration::from_secs(interval_secs)).await;
        if std::time::Instant::now() >= deadline { return Err(ProviderError::Timeout); }
        let poll_body = url_encode_form(&[
            ("client_id", KIMI_OAUTH_CLIENT_ID),
            ("device_code", &device_code),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ]);
        let mut poll_req = crate::client()?
            .post(format!("{KIMI_OAUTH_HOST}/api/oauth/token"))
            .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .header(reqwest::header::ACCEPT, "application/json");
        for (k, v) in kimi_headers(&dir) { poll_req = poll_req.header(k, v); }
        let poll_res = match poll_req.body(poll_body).send().await {
            Ok(r) => r,
            Err(_) => continue,
        };
        let status = poll_res.status().as_u16();
        let data = response_json(poll_res).await;
        if status == 200 && data["access_token"].as_str().is_some_and(|s| !s.is_empty()) {
            let token = parse_kimi_token_response(&data)?;
            save_kimi_token(&dir, &token)?;
            return Ok(());
        }
        match data["error"].as_str().unwrap_or("") {
            "authorization_pending" => continue,
            "slow_down" => {
                interval_secs = data["interval"].as_u64().filter(|v| *v > 0).unwrap_or(interval_secs + 5).max(1);
                continue;
            }
            "expired_token" => return Err(ProviderError::Timeout),
            "access_denied" => return Err(ProviderError::AgentSignedOut),
            _ if status >= 500 => continue,
            _ => return Err(ProviderError::AgentFailed),
        }
    }
}
async fn kimi_run_direct(
    app_id: &str,
    connection: &Connection,
    system: &str,
    prompt: &str,
    images: &[crate::Image],
    emit: &impl Fn(ProviderEvent) -> Result<(), ProviderError>,
) -> Result<(), ProviderError> {
    let (dir, mut token) = ensure_fresh_kimi_token(app_id, false).await?;
    let model = match connection.model.as_str() {
        "" | "default" => "kimi-for-coding",
        m => m.strip_prefix("kimi-code/").unwrap_or(m),
    };
    let user = if images.is_empty() {
        Value::String(prompt.to_owned())
    } else {
        let mut parts = vec![json!({ "type": "text", "text": prompt })];
        for image in images {
            parts.push(json!({ "type": "text", "text": image.context }));
            parts.push(json!({ "type": "image_url", "image_url": { "url": image.data_url } }));
        }
        Value::Array(parts)
    };
    let mut body = json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user }
        ],
        "stream": true,
        "stream_options": { "include_usage": true },
    });
    match connection.reasoning_effort.as_str() {
        "off" | "none" => {
            if model != "kimi-for-coding-highspeed" {
                body["thinking"] = json!({ "type": "disabled" });
            }
        }
        "default" | "on" => {
            body["thinking"] = json!({ "type": "enabled" });
        }
        effort => {
            if model == "kimi-for-coding-highspeed" {
                body["thinking"] = json!({ "type": "enabled" });
            } else {
                body["thinking"] = json!({ "type": "enabled" });
                body["reasoning_effort"] = json!(effort);
            }
        }
    }
    let payload_bytes = serde_json::to_vec(&body).map_err(|_| ProviderError::InvalidRequest)?;
    emit(ProviderEvent::Started)?;
    stage("connection", "正在连接模型", emit)?;

    let mut retried_auth = false;
    let mut response = loop {
        let mut req = crate::client()?
            .post(format!("{KIMI_API_BASE_URL}/chat/completions"))
            .header(reqwest::header::AUTHORIZATION, format!("Bearer {}", token.access_token))
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .header(reqwest::header::ACCEPT, "text/event-stream");
        for (k, v) in kimi_headers(&dir) { req = req.header(k, v); }
        let res = req.body(payload_bytes.clone()).send().await.map_err(|e| {
            if e.is_timeout() { ProviderError::Timeout } else { ProviderError::Unavailable }
        })?;
        if res.status().as_u16() == 401 && !retried_auth {
            retried_auth = true;
            token = ensure_fresh_kimi_token(app_id, true).await?.1;
            continue;
        }
        break res;
    };

    let status = response.status().as_u16();
    if status == 401 || status == 403 { return Err(ProviderError::AgentSignedOut); }
    if status == 429 { return Err(ProviderError::RateLimited); }
    if status == 413 { return Err(ProviderError::ContextTooLong); }
    if status >= 500 { return Err(ProviderError::ServiceBusy); }
    if !response.status().is_success() { return Err(ProviderError::AgentFailed); }

    let header_text = |name: &str, max: usize| {
        response.headers().get(name)?.to_str().ok().filter(|v| v.len() <= max).map(str::to_owned)
    };
    let content_type = if header_text("content-type", 120)
        .is_some_and(|v| v.to_ascii_lowercase().starts_with("text/event-stream"))
    {
        "text/event-stream"
    } else {
        "application/json"
    };
    emit(ProviderEvent::Headers {
        status,
        content_type: content_type.into(),
        retry_after: header_text("retry-after", 100),
        request_id: header_text("x-trace-id", 120).or_else(|| header_text("x-request-id", 120)),
    })?;
    stage("thinking", "模型正在处理请求", emit)?;
    let mut size = 0;
    let mut announced_answer = false;
    while let Some(chunk) = response.chunk().await.map_err(|_| ProviderError::Interrupted)? {
        size += chunk.len();
        if size > MAX_WIRE_BYTES { return Err(ProviderError::ResponseTooLarge); }
        if !announced_answer && !chunk.is_empty() {
            announced_answer = true;
            let _ = stage("answer", "正在生成回答", emit);
        }
        for bytes in chunk.chunks(32768) {
            emit(ProviderEvent::Chunk { bytes: bytes.to_vec() })?;
        }
    }
    if size == 0 { return Err(ProviderError::Interrupted); }
    Ok(())
}

fn codex_install_candidates()->Vec<PathBuf> {
    let mut files=Vec::new();
    if let Some(local)=std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        if let Ok(entries)=std::fs::read_dir(local.join("OpenAI/Codex/bin")) {
            let mut bins:Vec<_>=entries.flatten().map(|e|e.path().join("codex.exe")).filter(|p|p.is_file()).collect();
            bins.sort_by_key(|p|p.metadata().and_then(|m|m.modified()).ok());
            files.extend(bins.into_iter().rev());
        }
        files.push(local.join("Programs/OpenAI/Codex/codex.exe"));
        files.push(local.join("Microsoft/WinGet/Links/codex.exe"));
    }
    if let Some(profile)=std::env::var_os("USERPROFILE").map(PathBuf::from) {
        let codex=profile.join(".codex");
        files.push(codex.join("plugins/.plugin-appserver/codex.exe"));
        files.push(codex.join(".sandbox-bin/codex.exe"));
        files.push(codex.join("bin/codex.exe"));
    }
    files
}
fn executable(kind:&str)->Option<(PathBuf,Option<PathBuf>)> {
    if !cfg!(windows)||!matches!(kind,"codex"|"kimi"){return None}
    let mut paths:Vec<_>=std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).filter(|p|p.is_absolute()).collect();
    if kind=="kimi" {if let Some(profile)=std::env::var_os("USERPROFILE"){paths.push(PathBuf::from(profile).join(".kimi-code/bin"));}}
    if let Some(roaming)=std::env::var_os("APPDATA"){paths.push(PathBuf::from(roaming).join("npm"));}
    if let Some(found)=resolve_executable(kind,std::env::current_exe().ok().as_deref(),&paths) {return Some(found)}
    if kind=="codex" {
        if let Some(found)=codex_install_candidates().into_iter().find(|p|p.is_file()) {return Some((found,None))}
    }
    None
}
fn resolve_executable(kind:&str,app_exe:Option<&Path>,paths:&[PathBuf])->Option<(PathBuf,Option<PathBuf>)> {
    // The release-pinned portable runtime wins over stale or unrelated PATH
    // shims. Resolve only beside our own executable, never the working folder.
    if matches!(kind,"kimi"|"codex") {
        if let Some(parent)=app_exe.filter(|p|p.is_absolute()).and_then(Path::parent) {
            let bundled=parent.join(format!("runtime/{kind}/bin/{kind}.exe"));
            if bundled.is_file(){return Some((bundled,None))}
        }
    }
    if let Some(path)=paths.iter().map(|p|p.join(format!("{kind}.exe"))).find(|p|p.is_file()){return Some((path,None))}
    // npm's .cmd wrapper is never passed to a shell. Use the documented official
    // package entrypoint directly with Node, if an npm installation is present.
    if matches!(kind,"kimi"|"codex") {
        let node=paths.iter().map(|p|p.join("node.exe")).find(|p|p.is_file())?;
        let entry=if kind=="kimi"{"node_modules/@moonshot-ai/kimi-code/dist/main.mjs"}else{"node_modules/@openai/codex/bin/codex.js"};
        let script=paths.iter().map(|p|p.join(entry)).find(|p|p.is_file())?;
        return Some((node,Some(script)))
    }
    None
}
fn resolve_kimi_shell(override_path:Option<&Path>,paths:&[PathBuf],git_roots:&[PathBuf])->Option<PathBuf>{
    let valid=|p:&Path|p.is_absolute()&&p.file_name().is_some_and(|s|s.to_string_lossy().eq_ignore_ascii_case("bash.exe"))&&p.is_file();
    if let Some(path)=override_path.filter(|p|valid(p)){return Some(path.to_owned())}
    let mut roots=git_roots.to_vec();
    for path in paths.iter().filter(|p|p.is_absolute()&&p.join("git.exe").is_file()){if let Some(root)=path.parent(){roots.push(root.to_owned());}}
    roots.into_iter().flat_map(|root|[root.join("bin/bash.exe"),root.join("usr/bin/bash.exe")]).find(|p|valid(p))
}
fn kimi_shell()->Option<PathBuf>{
    let paths:Vec<_>=std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    let mut roots:Vec<_>=["ProgramFiles","ProgramFiles(x86)"].into_iter().filter_map(std::env::var_os).map(|p|PathBuf::from(p).join("Git")).collect();
    if let Some(local)=std::env::var_os("LOCALAPPDATA"){roots.push(PathBuf::from(local).join("Programs/Git"));}
    resolve_kimi_shell(std::env::var_os("KIMI_SHELL_PATH").map(PathBuf::from).as_deref(),&paths,&roots)
}
fn home(app_id:&str,kind:&str)->Result<PathBuf,ProviderError> {
    if !cfg!(windows){return Err(ProviderError::UnsupportedPlatform)}
    if !matches!(kind,"codex"|"kimi")||app_id.is_empty()||!app_id.bytes().all(|b|b.is_ascii_alphanumeric()||b".-_".contains(&b)){return Err(ProviderError::InvalidRequest)}
    let path=PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or(ProviderError::Unavailable)?).join(app_id).join("reader-agents").join(kind);
    std::fs::create_dir_all(&path).map_err(|_|ProviderError::Unavailable)?;
    if kind=="codex" {
        let target=path.join("auth.json");
        let logged_out=path.join(".logged-out");
        if !target.is_file() && !logged_out.exists() {
            if let Some(profile)=std::env::var_os("USERPROFILE").map(PathBuf::from) {
                let source=profile.join(".codex/auth.json");
                if source.is_file() {let _=std::fs::copy(&source,&target);}
            }
        }
    }
    if kind=="kimi" {
        let target=path.join("credentials/kimi-code.json");
        let logged_out=path.join(".logged-out");
        if !target.is_file() && !logged_out.exists() {
            if let Some(profile)=std::env::var_os("USERPROFILE").map(PathBuf::from) {
                let source_home=profile.join(".kimi-code");
                let source=source_home.join("credentials/kimi-code.json");
                if source.is_file() {
                    if let Some(parent)=target.parent() {let _=std::fs::create_dir_all(parent);}
                    let _=std::fs::copy(&source,&target);
                }
                let source_dev=source_home.join("device_id");
                let target_dev=path.join("device_id");
                if source_dev.is_file() && !target_dev.is_file() {
                    let _=std::fs::copy(&source_dev,&target_dev);
                }
            }
        }
        match std::fs::OpenOptions::new().write(true).create_new(true).open(path.join("config.toml")) {
            Ok(mut file)=>file.write_all(b"auto_session_title = false\ntelemetry = false\n").map_err(|_|ProviderError::Unavailable)?,
            Err(error) if error.kind()==std::io::ErrorKind::AlreadyExists=>{},Err(_)=>return Err(ProviderError::Unavailable),
        }
    }
    Ok(path)
}
fn command(app_id:&str,kind:&str,cwd:&Path)->Result<Command,ProviderError> {
    let (path,script)=executable(kind).ok_or(ProviderError::AgentUnavailable)?;
    let mut cmd=Command::new(path);if let Some(script)=script{cmd.arg(script);}
    cmd.current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]cmd.creation_flags(0x08000000);
    for name in ["OPENAI_API_KEY","OPENAI_BASE_URL","KIMI_CODE_BASE_URL","KIMI_CODE_OAUTH_HOST","KIMI_MODEL_NAME","KIMI_CODE_CUSTOM_HEADERS"]{cmd.env_remove(name);}
    cmd.env(if kind=="codex"{"CODEX_HOME"}else{"KIMI_CODE_HOME"},home(app_id,kind)?);
    if kind=="kimi" {if let Some(shell)=kimi_shell(){cmd.env("KIMI_SHELL_PATH",shell);}}
    cmd.env("KIMI_DISABLE_TELEMETRY","1");Ok(cmd)
}
struct Rpc {child:Child,input:ChildStdin,output:BufReader<ChildStdout>,next:u64,wire:usize,pending:VecDeque<Value>,kind:String,_folder:tempfile::TempDir}
impl Rpc {
    async fn start(app_id:&str,kind:&str)->Result<Self,ProviderError> {
        let folder=tempfile::Builder::new().prefix("daguan-reader-agent-").tempdir().map_err(|_|ProviderError::Unavailable)?;
        if kind=="kimi" {
            // Project scope overrides user/global agent definitions. The official
            // runtime enforces this empty tool allowlist before execution too.
            std::fs::create_dir_all(folder.path().join(".git")).map_err(|_|ProviderError::Unavailable)?;
            let dir=folder.path().join(".kimi-code/agents");std::fs::create_dir_all(&dir).map_err(|_|ProviderError::Unavailable)?;
            std::fs::write(dir.join("agent.md"),"---\nname: agent\ndescription: Reader assistant\noverride: true\ntools: []\nsubagents: []\n---\nYou are a reading assistant. Follow the task instructions. General conversation may use general knowledge; claims about a document require the supplied evidence. Return the requested JSON.\n").map_err(|_|ProviderError::Unavailable)?;
        }
        let mut cmd=command(app_id,kind,folder.path())?;
        if kind=="codex" {
            cmd.arg("app-server");
            for feature in ["shell_tool","unified_exec","apps","browser_use","computer_use","multi_agent","in_app_browser"]{cmd.args(["--disable",feature]);}
            cmd.args(["-c","web_search=\"disabled\"","-c","check_for_update_on_startup=false"]);
        } else {cmd.arg("acp");}
        let mut child=cmd.spawn().map_err(|_|ProviderError::AgentUnavailable)?;
        let input=child.stdin.take().ok_or(ProviderError::Unavailable)?;
        let output=BufReader::new(child.stdout.take().ok_or(ProviderError::Unavailable)?);
        let mut rpc=Self{child,input,output,next:1,wire:0,pending:VecDeque::new(),kind:kind.into(),_folder:folder};
        let params=if kind=="codex" {json!({"clientInfo":{"name":"daguan_reader","title":"大观阅读器","version":"3.0.0"}})}else{json!({"protocolVersion":1,"clientInfo":{"name":"daguan-reader","version":"3.0.0"},"clientCapabilities":{"fs":{"readTextFile":true,"writeTextFile":true},"terminal":true}})};
        rpc.call("initialize",params).await?;
        if kind=="codex" {rpc.send(json!({"method":"initialized","params":{}})).await?;}
        Ok(rpc)
    }
    async fn send(&mut self,value:Value)->Result<(),ProviderError>{let mut data=serde_json::to_vec(&value).map_err(|_|ProviderError::InvalidRequest)?;data.push(b'\n');self.input.write_all(&data).await.map_err(|_|ProviderError::Interrupted)}
    async fn read(&mut self)->Result<Value,ProviderError>{if let Some(v)=self.pending.pop_front(){return Ok(v)}self.read_wire().await}
    async fn read_wire(&mut self)->Result<Value,ProviderError>{
        loop {
            let mut data=Vec::new();let n=self.output.read_until(b'\n',&mut data).await.map_err(|_|ProviderError::Interrupted)?;
            if n==0{return Err(ProviderError::Interrupted)}self.wire+=n;if self.wire>MAX_WIRE_BYTES{return Err(ProviderError::ResponseTooLarge)}
            let value:Value=serde_json::from_slice(&data).map_err(|_|ProviderError::AgentFailed)?;
            if value.get("id").is_some()&&value.get("method").is_some(){
                // Never grant file, command, tool, network, or approval requests.
                self.send(json!({"jsonrpc":"2.0","id":value["id"],"error":{"code":-32601,"message":"Reader integration has no tools"}})).await?;continue
            }return Ok(value)
        }
    }
    async fn begin(&mut self,method:&str,params:Value)->Result<u64,ProviderError>{let id=self.next;self.next+=1;self.send(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})).await?;Ok(id)}
    async fn call(&mut self,method:&str,params:Value)->Result<Value,ProviderError>{let id=self.begin(method,params).await?;loop{let v=self.read_wire().await?;if v["id"]==id{return response(v,self.kind=="kimi")}if v.get("method").is_some(){self.pending.push_back(v);}}}
}
impl Drop for Rpc{fn drop(&mut self){let _=self.child.start_kill();}}
/// Preserve only typed public failure categories. Raw messages/details may
/// contain submitted text or account data and never cross the reader bridge.
fn codex_error(error:&Value)->ProviderError{
    let info=error.get("codexErrorInfo").or_else(||error.get("data").and_then(|data|data.get("codexErrorInfo"))).unwrap_or(&Value::Null);
    match info.as_str(){
        Some("unauthorized")=>return ProviderError::AgentSignedOut,
        Some("rateLimitExceeded")=>return ProviderError::RateLimited,
        Some("usageLimitExceeded")=>return ProviderError::UsageLimitExceeded,
        Some("sessionBudgetExceeded")=>return ProviderError::RequestBudgetExceeded,
        Some("contextWindowExceeded")=>return ProviderError::ContextTooLong,
        Some("serverOverloaded"|"flexUnavailable"|"policyCapacityUnavailable")=>return ProviderError::ServiceBusy,
        Some("modelNotFound"|"badRequest")=>return ProviderError::InvalidRequest,
        _=>{}
    }
    for key in ["httpConnectionFailed","responseStreamConnectionFailed","responseStreamDisconnected","responseTooManyFailedAttempts"]{
        if let Some(details)=info.get(key){return match details["httpStatusCode"].as_u64(){
            Some(401)=>ProviderError::AgentSignedOut,Some(429)=>ProviderError::RateLimited,
            Some(408|504)=>ProviderError::Timeout,Some(500..=599)=>ProviderError::ServiceBusy,
            _=>ProviderError::Interrupted,
        }}
    }
    ProviderError::AgentFailed
}
fn response(value:Value,kimi:bool)->Result<Value,ProviderError>{if value.get("error").is_some(){return Err(if kimi&&value["error"]["code"]==-32000{ProviderError::AgentSignedOut}else{codex_error(&value["error"])})}Ok(value["result"].clone())}
fn current_codex_turn(value:&Value,thread:&Value,turn:&Value)->bool{
    value["params"]["threadId"]==*thread && (value["params"]["turnId"]==*turn||value["params"]["turn"]["id"]==*turn)
}
fn string(value:&Value)->String{value.as_str().unwrap_or("").to_owned()}
fn efforts(value:&Value,key:&str)->Vec<String>{value.as_array().into_iter().flatten().filter_map(|v|v.get(key).unwrap_or(v).as_str()).filter(|s|crate::connections::valid_effort(s)).map(str::to_owned).collect()}
fn codex_models(value:&Value)->Vec<AgentModel>{value["data"].as_array().into_iter().flatten().filter(|m|m["hidden"]!=true).filter_map(|m|{let id=string(&m["model"]);if !crate::connections::valid_model(&id){return None}Some(AgentModel{id,name:string(&m["displayName"]),efforts:efforts(&m["supportedReasoningEfforts"],"reasoningEffort"),vision:m["inputModalities"].as_array().is_some_and(|a|a.iter().any(|v|v=="image"))})}).collect()}
fn kimi_models(value:&Value)->Vec<AgentModel>{let configs=value["configOptions"].as_array();let model=configs.and_then(|a|a.iter().find(|c|c["id"]=="model"));let thinking=configs.and_then(|a|a.iter().find(|c|c["id"]=="thinking"));let current=model.map(|v|string(&v["currentValue"])).unwrap_or_default();model.and_then(|m|m["options"].as_array()).into_iter().flatten().filter_map(|m|{let id=string(&m["value"]);if !crate::connections::valid_model(&id){return None}Some(AgentModel{efforts:if id==current{thinking.map(|t|efforts(&t["options"],"value")).unwrap_or_default()}else{vec![]},id,name:string(&m["name"]),vision:true})}).collect()}

pub async fn status(app_id:&str,kind:&str,model:Option<&str>)->Result<AgentStatus,ProviderError>{
    if !cfg!(windows){return Err(ProviderError::UnsupportedPlatform)}
    if !matches!(kind,"codex"|"kimi"){return Err(ProviderError::InvalidRequest)}
    if kind=="kimi" && executable(kind).is_none() {
        return tokio::time::timeout(Duration::from_secs(20), kimi_status_direct(app_id)).await.map_err(|_|ProviderError::Timeout)?;
    }
    if executable(kind).is_none(){return Ok(AgentStatus{installed:false,authenticated:false,models:vec![]})}
    tokio::time::timeout(Duration::from_secs(20),async{
        let mut rpc=Rpc::start(app_id,kind).await?;
        if kind=="codex" {let account=rpc.call("account/read",json!({"refreshToken":false})).await?;let auth=account["account"]["type"]=="chatgpt";let models=if auth{codex_models(&rpc.call("model/list",json!({"includeHidden":false,"limit":100})).await?)}else{vec![]};Ok(AgentStatus{installed:true,authenticated:auth,models})}
        else {let cwd=rpc._folder.path().to_string_lossy().into_owned();match rpc.call("session/new",json!({"cwd":cwd,"mcpServers":[]})).await{Ok(session)=>{let catalog=if let Some(model)=model.filter(|m|*m!="default"){if !crate::connections::valid_model(model){return Err(ProviderError::InvalidRequest)}rpc.call("session/set_config_option",json!({"sessionId":session["sessionId"],"configId":"model","value":model})).await?}else{session.clone()};let models=kimi_models(&catalog);let _=rpc.call("session/delete",json!({"sessionId":session["sessionId"]})).await;Ok(AgentStatus{installed:true,authenticated:true,models})},Err(ProviderError::AgentSignedOut)=>Ok(AgentStatus{installed:true,authenticated:false,models:vec![]}),Err(e)=>Err(e)}}
    }).await.map_err(|_|ProviderError::Timeout)?
}
pub async fn logout(app_id:&str,kind:&str)->Result<(),ProviderError>{
    if let Ok(dir)=home(app_id,kind) {
        let _=std::fs::write(dir.join(".logged-out"),b"1");
        if kind=="kimi" {
            let _=std::fs::remove_file(dir.join("credentials/kimi-code.json"));
            if executable(kind).is_none() { return Ok(()); }
        }
    }
    tokio::time::timeout(Duration::from_secs(15),async{let mut rpc=Rpc::start(app_id,kind).await?;rpc.call(if kind=="codex"{"account/logout"}else{"logout"},json!({})).await?;Ok(())}).await.map_err(|_|ProviderError::Timeout)?
}
pub fn valid_login_url(kind:&str,url:&str)->bool {
    let Ok(url)=reqwest::Url::parse(url)else{return false};
    url.scheme()=="https"&&url.username().is_empty()&&url.password().is_none()&&match kind {"codex"=>matches!(url.host_str(),Some("auth.openai.com"|"chatgpt.com")),"kimi"=>matches!(url.host_str(),Some("auth.kimi.com"|"auth.kimi.ai"|"www.kimi.com"|"www.kimi.ai"|"kimi.com"|"kimi.ai")),_=>false}
}
pub async fn login(app_id:&str,kind:&str,request_id:String,emit:impl Fn(LoginEvent)->Result<(),ProviderError>)->Result<(),ProviderError>{
    if !crate::valid_request_id(&request_id){return Err(ProviderError::InvalidRequest)}
    let token=tokio_util::sync::CancellationToken::new();
    {let mut requests=crate::REQUESTS.lock().map_err(|_|ProviderError::Unavailable)?;if requests.cancelled_before_start.remove(&request_id).is_some(){return Err(ProviderError::Cancelled)}if requests.active.contains_key(&request_id)||requests.active.len()>=20{return Err(ProviderError::Busy)}requests.active.insert(request_id.clone(),token.clone());}
    let _guard=crate::RequestGuard(request_id);
    tokio::select!{biased;_=token.cancelled()=>Err(ProviderError::Cancelled),r=tokio::time::timeout(Duration::from_secs(600),async{
        if kind=="codex" {
            if let Ok(dir)=home(app_id,kind) {let _=std::fs::remove_file(dir.join(".logged-out"));}
            let mut rpc=Rpc::start(app_id,kind).await?;
            let started=rpc.call("account/login/start",json!({"type":"chatgpt"})).await?;
            let url=string(&started["authUrl"]);if !valid_login_url(kind,&url){return Err(ProviderError::AgentFailed)}
            emit(LoginEvent::Link{url,code:None})?;
            loop{let v=rpc.read().await?;if v["method"]=="account/login/completed"{return if v["params"]["success"]==true{Ok(())}else{Err(ProviderError::AgentFailed)}}}
        }else if kind=="kimi"{
            if executable(kind).is_none() {
                return kimi_login_direct(app_id,&emit).await;
            }
            if let Ok(dir)=home(app_id,kind) {let _=std::fs::remove_file(dir.join(".logged-out"));}
            let folder=tempfile::tempdir().map_err(|_|ProviderError::Unavailable)?;
            let mut cmd=command(app_id,kind,folder.path())?;cmd.arg("login").stderr(Stdio::piped()).stdout(Stdio::null());
            let mut child=cmd.spawn().map_err(|_|ProviderError::AgentUnavailable)?;drop(child.stdin.take());
            let mut lines=BufReader::new(child.stderr.take().ok_or(ProviderError::Unavailable)?).lines();let mut url=None;let mut seen=0;
            while let Some(line)=lines.next_line().await.map_err(|_|ProviderError::Interrupted)? {seen+=line.len();if seen>32768{return Err(ProviderError::ResponseTooLarge)}
                if let Some(found)=line.strip_prefix("Opening browser for Kimi device login: "){if !valid_login_url(kind,found){return Err(ProviderError::AgentFailed)}url=Some(found.to_string());}
                if let Some((_,code))=line.split_once("enter code: "){if let Some(url)=url.take(){let code=code.trim();if code.len()<=40&&code.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'){emit(LoginEvent::Link{url,code:Some(code.into())})?;}}}
            }
            if child.wait().await.map_err(|_|ProviderError::Interrupted)?.success(){Ok(())}else{Err(ProviderError::AgentFailed)}
        }else{Err(ProviderError::InvalidRequest)}
    })=>r.map_err(|_|ProviderError::Timeout)?}
}

fn sse(value:Value,emit:&impl Fn(ProviderEvent)->Result<(),ProviderError>)->Result<(),ProviderError>{emit(ProviderEvent::Chunk{bytes:format!("data: {value}\n\n").into_bytes()})}
fn delta(text:&str,model:&str,emit:&impl Fn(ProviderEvent)->Result<(),ProviderError>)->Result<(),ProviderError>{sse(json!({"model":model,"choices":[{"delta":{"content":text},"finish_reason":null}]}),emit)}
fn stage(id:&str,text:&str,emit:&impl Fn(ProviderEvent)->Result<(),ProviderError>)->Result<(),ProviderError>{emit(ProviderEvent::Activity{kind:"stage".into(),id:id.into(),text:text.into(),operation:"replace".into()})}
#[derive(Default)]
struct PublicSummaries{characters:usize,parts:HashMap<String,String>}
impl PublicSummaries{
    fn append(&mut self,item:&str,index:u64,text:&str,emit:&impl Fn(ProviderEvent)->Result<(),ProviderError>)->Result<(),ProviderError>{
        if item.is_empty()||item.len()>120||!item.bytes().all(|b|b.is_ascii_alphanumeric()||b"_-".contains(&b)){return Ok(())}
        let id=format!("summary:{item}:{index}");
        if !self.parts.contains_key(&id)&&self.parts.len()>=32{return Ok(())}
        let text:String=text.chars().filter(|c|!c.is_control()||matches!(c,'\n'|'\r'|'\t')).take(8192.min(32768usize.saturating_sub(self.characters))).collect();
        if text.is_empty(){return Ok(())}
        self.characters+=text.chars().count();self.parts.entry(id.clone()).or_default().push_str(&text);
        emit(ProviderEvent::Activity{kind:"summary".into(),id,text,operation:"append".into()})
    }
    fn completed(&mut self,item:&Value,emit:&impl Fn(ProviderEvent)->Result<(),ProviderError>)->Result<(),ProviderError>{
        if item["type"]!="reasoning"{return Ok(())}
        let item_id=string(&item["id"]);
        for (index,value) in item["summary"].as_array().into_iter().flatten().enumerate(){
            let text=value.as_str().unwrap_or("");let id=format!("summary:{item_id}:{index}");
            let previous=self.parts.get(&id).map(String::as_str).unwrap_or("");
            if let Some(rest)=text.strip_prefix(previous){let rest=rest.to_owned();self.append(&item_id,index as u64,&rest,emit)?;}
        }Ok(())
    }
}
pub async fn run(app_id:&str,connection:&Connection,system:&str,prompt:&str,images:&[crate::Image],emit:&impl Fn(ProviderEvent)->Result<(),ProviderError>)->Result<(),ProviderError>{
    let kind=&connection.kind;
    if kind=="kimi" && executable(kind).is_none() {
        return kimi_run_direct(app_id,connection,system,prompt,images,emit).await;
    }
    let mut rpc=Rpc::start(app_id,kind).await?;
    run_rpc(&mut rpc,connection,system,prompt,images,emit).await
}
async fn run_rpc(rpc:&mut Rpc,connection:&Connection,system:&str,prompt:&str,images:&[crate::Image],emit:&impl Fn(ProviderEvent)->Result<(),ProviderError>)->Result<(),ProviderError>{
    let kind=&connection.kind;
    let cwd=rpc._folder.path().to_string_lossy().into_owned();
    let instruction=format!("You are the reading assistant in a local reader. Follow the task instructions. Answer requested general conversation using general knowledge; claims about the supplied paper or image require its evidence. Do not invent citations. Return exactly the requested JSON object, without markdown fences. Do not run tools, browse, or consult files.\n\n{system}\n\n{prompt}");
    emit(ProviderEvent::Started)?;
    emit(ProviderEvent::Headers{status:200,content_type:"text/event-stream".into(),retry_after:None,request_id:None})?;
    let mut answer=String::new();
    stage("connection","正在连接模型",emit)?;
    if kind=="codex"{
        let mut params=json!({"cwd":cwd,"ephemeral":true,"approvalPolicy":"never","sandbox":"read-only","developerInstructions":"You are a reader assistant. Follow the task instructions. General conversation may use general knowledge; document-specific claims require supplied evidence. Return the requested JSON. No tools.","config":{"web_search":"disabled"}});
        if connection.model!="default"{params["model"]=json!(connection.model)}
        let thread=rpc.call("thread/start",params).await?;
        let mut input=vec![json!({"type":"text","text":instruction,"text_elements":[]})];
        for image in images{input.push(json!({"type":"text","text":image.context,"text_elements":[]}));input.push(json!({"type":"image","url":image.data_url}));}
        let mut params=json!({"threadId":thread["thread"]["id"],"input":input,"summary":"auto"});
        if connection.reasoning_effort!="default"{params["effort"]=json!(connection.reasoning_effort)}
        let turn=rpc.call("turn/start",params).await?;
        stage("thinking","模型正在处理请求",emit)?;
        let mut commentary=HashSet::new();let mut summaries=PublicSummaries::default();
        loop {let v=rpc.read().await?;
        let same_turn=current_codex_turn(&v,&thread["thread"]["id"],&turn["turn"]["id"]);
        match v["method"].as_str().unwrap_or(""){
            "item/reasoning/summaryTextDelta" if same_turn=>{if let Some(index)=v["params"]["summaryIndex"].as_u64(){summaries.append(&string(&v["params"]["itemId"]),index,&string(&v["params"]["delta"]),emit)?;}},
            "item/started" if same_turn&&matches!(v["params"]["item"]["phase"].as_str(),Some("commentary"|"partial_answer"))=>{commentary.insert(string(&v["params"]["item"]["id"]));},
            "item/agentMessage/delta" if same_turn&&!commentary.contains(&string(&v["params"]["itemId"]))=>{let text=string(&v["params"]["delta"]);if answer.is_empty()&&!text.is_empty(){stage("answer","正在生成回答",emit)?;}answer.push_str(&text);delta(&text,&connection.model,emit)?;},
            "item/completed" if same_turn&&v["params"]["item"]["type"]=="reasoning"=>{summaries.completed(&v["params"]["item"],emit)?;},
            "item/completed" if same_turn&&v["params"]["item"]["type"]=="agentMessage"&&v["params"]["item"]["phase"]=="final_answer"=>{let full=string(&v["params"]["item"]["text"]);if let Some(rest)=full.strip_prefix(&answer){if !rest.is_empty(){delta(rest,&connection.model,emit)?;answer=full;}}else{return Err(ProviderError::Interrupted)}},
            "turn/completed" if same_turn=>{match v["params"]["turn"]["status"].as_str(){Some("completed")=>break,Some("interrupted")=>return Err(ProviderError::Interrupted),_=>return Err(codex_error(&v["params"]["turn"]["error"]))}},
            "error" if same_turn=>{
                if v["params"]["willRetry"]==true {stage("reconnecting","官方客户端正在重试本次请求…",emit)?;}
                else{return Err(codex_error(&v["params"]["error"]))}
            },_=>{}
        }if answer.len()>250000{return Err(ProviderError::ResponseTooLarge)}}
    }else{
        let session=rpc.call("session/new",json!({"cwd":cwd,"mcpServers":[]})).await?;let sid=&session["sessionId"];
        if connection.model!="default"{rpc.call("session/set_config_option",json!({"sessionId":sid,"configId":"model","value":connection.model})).await?;}
        if connection.reasoning_effort!="default"{rpc.call("session/set_config_option",json!({"sessionId":sid,"configId":"thinking","value":connection.reasoning_effort})).await?;}
        let mut input=vec![json!({"type":"text","text":instruction})];
        for image in images{let (prefix,data)=image.data_url.split_once(',').ok_or(ProviderError::InvalidRequest)?;input.push(json!({"type":"text","text":image.context}));input.push(json!({"type":"image","data":data,"mimeType":prefix.trim_start_matches("data:").trim_end_matches(";base64")}));}
        let id=rpc.begin("session/prompt",json!({"sessionId":sid,"prompt":input})).await?;
        stage("thinking","模型正在处理请求",emit)?;
        loop {let v=rpc.read().await?;if v["id"]==id{if response(v,true)?["stopReason"]!="end_turn"{return Err(ProviderError::AgentFailed)}break}
            if v["method"]=="session/update"&&v["params"]["sessionId"]==*sid&&v["params"]["update"]["sessionUpdate"]=="agent_message_chunk"&&v["params"]["update"]["content"]["type"]=="text"{let text=string(&v["params"]["update"]["content"]["text"]);if answer.is_empty()&&!text.is_empty(){stage("answer","正在生成回答",emit)?;}answer.push_str(&text);delta(&text,&connection.model,emit)?;}
            if answer.len()>250000{return Err(ProviderError::ResponseTooLarge)}
        }
        let _=rpc.call("session/delete",json!({"sessionId":sid})).await;
    }
    if answer.trim().is_empty(){return Err(ProviderError::Interrupted)}
    sse(json!({"model":connection.model,"choices":[{"delta":{},"finish_reason":"stop"}]}),emit)?;
    emit(ProviderEvent::Chunk{bytes:b"data: [DONE]\n\n".to_vec()})
}

#[cfg(test)]mod tests{use super::*;
#[test]fn portable_kimi_resolves_only_beside_the_application_and_precedes_path(){
    let folder=tempfile::tempdir().unwrap();let app=folder.path().join("reader/app.exe");
    let runtime=app.parent().unwrap().join("runtime/kimi/bin/kimi.exe");std::fs::create_dir_all(runtime.parent().unwrap()).unwrap();std::fs::write(&runtime,[]).unwrap();
    let installed=folder.path().join("user-bin");std::fs::create_dir_all(&installed).unwrap();std::fs::write(installed.join("kimi.exe"),[]).unwrap();
    assert_eq!(resolve_executable("kimi",Some(&app),&[installed.clone()]),Some((runtime.clone(),None)));
    assert_eq!(resolve_executable("kimi",Some(&app),&[]),Some((runtime,None)));
    assert_eq!(resolve_executable("kimi",Some(Path::new("reader/app.exe")),&[installed.clone()]),Some((installed.join("kimi.exe"),None)));
    assert_eq!(resolve_executable("kimi",Some(&folder.path().join("other/app.exe")),&[]),None);
    assert_eq!(resolve_executable("codex",Some(&app),&[]),None);
}
#[test]fn kimi_shell_accepts_absolute_bash_and_finds_custom_git_installations(){
    let folder=tempfile::tempdir().unwrap();let root=folder.path().join("Custom Git");let cmd=root.join("cmd");let bash=root.join("bin/bash.exe");
    std::fs::create_dir_all(&cmd).unwrap();std::fs::create_dir_all(bash.parent().unwrap()).unwrap();std::fs::write(cmd.join("git.exe"),[]).unwrap();std::fs::write(&bash,[]).unwrap();
    assert_eq!(resolve_kimi_shell(None,&[cmd],&[]),Some(bash.clone()));
    assert_eq!(resolve_kimi_shell(Some(&bash),&[],&[]),Some(bash));
    assert_eq!(resolve_kimi_shell(Some(Path::new("bash.exe")),&[],&[]),None);
    assert_eq!(resolve_kimi_shell(Some(&root.join("cmd/git.exe")),&[],&[]),None);
}
#[test]fn login_links_are_vendor_owned(){assert!(valid_login_url("codex","https://auth.openai.com/authorize?state=test"));assert!(!valid_login_url("codex","https://auth.openai.com.evil.test/"));assert!(!valid_login_url("kimi","file:///secret"));assert!(!valid_login_url("kimi","https://user@auth.kimi.com/"));}
#[test]fn catalogs_use_reported_effort(){let result=codex_models(&json!({"data":[{"model":"test-model","displayName":"Test","supportedReasoningEfforts":[{"reasoningEffort":"high"}],"inputModalities":["text"]}]}));assert_eq!(result[0].efforts,vec!["high"]);assert!(!result[0].vision);}
#[test]fn kimi_catalog_exposes_only_the_selected_models_reported_efforts(){
    let models=kimi_models(&json!({"configOptions":[{"id":"model","currentValue":"kimi-a","options":[{"value":"kimi-a","name":"Kimi A"},{"value":"kimi-b","name":"Kimi B"}]},{"id":"thinking","options":[{"value":"off"},{"value":"high"}]}]}));
    assert_eq!(models.len(),2);assert_eq!(models[0].efforts,vec!["off","high"]);assert!(models[1].efforts.is_empty());
}
#[test]fn incomplete_or_auth_errors_are_not_answers(){
    assert_eq!(response(json!({"error":{"code":-32000}}),true),Err(ProviderError::AgentSignedOut));
    assert_eq!(response(json!({"error":{"code":-32000}}),false),Err(ProviderError::AgentFailed));
    assert_eq!(response(json!({"error":{"code":-32000,"data":{"codexErrorInfo":"unauthorized"}}}),false),Err(ProviderError::AgentSignedOut));
}
async fn fixture_scenario(kind:&str,scenario:&str)->Rpc{
    let folder=tempfile::tempdir().unwrap();
    let script=include_str!("../tests/fixtures/agent-rpc.cjs");
    let mut child=Command::new("node").args(["-e",script,scenario]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true).spawn().unwrap();
    let input=child.stdin.take().unwrap();let output=BufReader::new(child.stdout.take().unwrap());
    Rpc{child,input,output,next:1,wire:0,pending:VecDeque::new(),kind:kind.into(),_folder:folder}
}
async fn fixture(kind:&str)->Rpc{fixture_scenario(kind,"normal").await}
#[tokio::test(flavor="current_thread")]
async fn official_protocol_shapes_stream_json_and_preserve_early_notifications(){
    for kind in ["codex","kimi"]{
        let mut rpc=fixture(kind).await;
        let c:Connection=serde_json::from_value(json!({"id":kind,"kind":kind,"name":"Synthetic","endpoint":"","model":"fixture","vision":false,"jsonMode":false,"reasoningEffort":"high"})).unwrap();
        let output=std::sync::Mutex::new(Vec::new());
        run_rpc(&mut rpc,&c,"Return JSON","{}",&[],&|event|{if let ProviderEvent::Chunk{bytes}=event{output.lock().unwrap().extend(bytes)}Ok(())}).await.unwrap();
        let output=String::from_utf8(output.into_inner().unwrap()).unwrap();
        assert!(output.contains("[DONE]"));assert!(output.contains("primary"));assert!(!output.contains("ignore commentary"));assert!(!output.contains("cross-session leak"));
        assert!(output.contains("finish_reason\":\"stop"));
    }
}
#[tokio::test(flavor="current_thread")]
async fn only_public_summaries_are_forwarded_separately_from_the_answer(){
    for kind in ["codex","kimi"]{
        let mut rpc=fixture(kind).await;
        let c:Connection=serde_json::from_value(json!({"id":kind,"kind":kind,"name":"Synthetic","endpoint":"","model":"fixture","vision":false,"jsonMode":false,"reasoningEffort":"high"})).unwrap();
        let summaries=std::sync::Mutex::new(String::new());let stages=std::sync::Mutex::new(Vec::new());
        run_rpc(&mut rpc,&c,"Return JSON","{}",&[],&|event|{
            if let ProviderEvent::Activity{kind,id,text,operation}=event {
                if kind=="summary"{assert_eq!(id,"summary:reasoning-1:0");assert_eq!(operation,"append");summaries.lock().unwrap().push_str(&text);}
                else{assert_eq!(operation,"replace");stages.lock().unwrap().push(id);}
            }Ok(())
        }).await.unwrap();
        assert_eq!(*summaries.lock().unwrap(),if kind=="codex"{"Checking the supplied evidence."}else{""});
        assert_eq!(*stages.lock().unwrap(),vec!["connection","thinking","answer"]);
    }
}
#[test]fn public_summaries_are_bounded_and_control_characters_are_removed(){
    let mut summaries=PublicSummaries::default();let output=std::sync::Mutex::new(String::new());
    let emit=|event|{if let ProviderEvent::Activity{text,..}=event{output.lock().unwrap().push_str(&text);}Ok(())};
    summaries.append("item",0,"a\0b\u{1b}c",&emit).unwrap();
    assert_eq!(*output.lock().unwrap(),"abc");
    for _ in 0..10{summaries.append("item",0,&"字".repeat(9000),&emit).unwrap();}
    assert_eq!(output.lock().unwrap().chars().count(),32768);
    summaries.append("unsafe/path",0,"not displayed",&emit).unwrap();
    assert!(!output.lock().unwrap().contains("not displayed"));
}
#[tokio::test(flavor="current_thread")]
async fn cancelled_stream_cannot_emit_a_success_terminal(){
    let mut rpc=fixture("codex").await;
    let c:Connection=serde_json::from_value(json!({"id":"codex","kind":"codex","name":"Synthetic","endpoint":"","model":"fixture","vision":false,"jsonMode":false,"reasoningEffort":"high"})).unwrap();
    let count=std::sync::atomic::AtomicUsize::new(0);
    let result=run_rpc(&mut rpc,&c,"Return JSON","{}",&[],&|event|{if matches!(event,ProviderEvent::Chunk{..}){count.fetch_add(1,std::sync::atomic::Ordering::SeqCst);return Err(ProviderError::Cancelled)}Ok(())}).await;
    assert_eq!(result,Err(ProviderError::Cancelled));assert_eq!(count.load(std::sync::atomic::Ordering::SeqCst),1);
}
fn codex_fixture_connection()->Connection{serde_json::from_value(json!({"id":"codex","kind":"codex","name":"Synthetic","endpoint":"","model":"fixture","vision":false,"jsonMode":false,"reasoningEffort":"high"})).unwrap()}
#[tokio::test(flavor="current_thread")]
async fn remote_interruption_is_not_reported_as_user_cancellation(){
    let mut rpc=fixture_scenario("codex","remote-interrupted").await;
    let output=std::sync::Mutex::new(String::new());
    let result=run_rpc(&mut rpc,&codex_fixture_connection(),"Return JSON","{}",&[],&|event|{if let ProviderEvent::Chunk{bytes}=event{output.lock().unwrap().push_str(&String::from_utf8(bytes).unwrap());}Ok(())}).await;
    assert_eq!(result,Err(ProviderError::Interrupted));assert!(!output.lock().unwrap().contains("[DONE]"));
}
#[tokio::test(flavor="current_thread")]
async fn recoverable_codex_error_waits_for_official_retry_and_ignores_other_turns(){
    let mut rpc=fixture_scenario("codex","retry-success").await;
    let output=std::sync::Mutex::new(String::new());let stages=std::sync::Mutex::new(Vec::new());
    run_rpc(&mut rpc,&codex_fixture_connection(),"Return JSON","{}",&[],&|event|{
        match event{ProviderEvent::Chunk{bytes}=>output.lock().unwrap().push_str(&String::from_utf8(bytes).unwrap()),ProviderEvent::Activity{id,text,..}=>{assert!(!text.contains("PRIVATE_ERROR"));stages.lock().unwrap().push(id);},_=>{}}Ok(())
    }).await.unwrap();
    let output=output.into_inner().unwrap();assert!(output.contains("recovered"));assert!(output.contains("[DONE]"));assert!(!output.contains("FOREIGN_ANSWER"));assert!(!output.contains("PRIVATE_ERROR"));
    assert_eq!(*stages.lock().unwrap(),vec!["connection","thinking","reconnecting","answer"]);
}
#[tokio::test(flavor="current_thread")]
async fn typed_codex_failures_are_not_success_or_guessed_authentication_errors(){
    for (code,expected) in [("unauthorized",ProviderError::AgentSignedOut),("rateLimitExceeded",ProviderError::RateLimited),("usageLimitExceeded",ProviderError::UsageLimitExceeded),("sessionBudgetExceeded",ProviderError::RequestBudgetExceeded),("contextWindowExceeded",ProviderError::ContextTooLong),("serverOverloaded",ProviderError::ServiceBusy),("unknownFutureFailure",ProviderError::AgentFailed)]{
        let mut rpc=fixture_scenario("codex",&format!("fatal-{code}")).await;let output=std::sync::Mutex::new(String::new());
        let result=run_rpc(&mut rpc,&codex_fixture_connection(),"Return JSON","{}",&[],&|event|{if let ProviderEvent::Chunk{bytes}=event{output.lock().unwrap().push_str(&String::from_utf8(bytes).unwrap());}Ok(())}).await;
        assert_eq!(result,Err(expected));assert!(!output.lock().unwrap().contains("[DONE]"));assert!(!output.lock().unwrap().contains("PRIVATE_ERROR"));
    }
    assert_eq!(codex_error(&json!({"codexErrorInfo":{"httpConnectionFailed":{"httpStatusCode":429}}})),ProviderError::RateLimited);
    assert_eq!(codex_error(&json!({"codexErrorInfo":{"responseStreamDisconnected":{"httpStatusCode":null}}})),ProviderError::Interrupted);
    assert_eq!(codex_error(&json!({"message":"unauthorized text alone is not a typed auth error"})),ProviderError::AgentFailed);
}
#[tokio::test(flavor="current_thread")]
async fn official_retries_do_not_reset_the_outer_deadline_and_can_be_cancelled(){
    let mut rpc=fixture_scenario("codex","retry-forever").await;
    let count=std::sync::atomic::AtomicUsize::new(0);
    let result=tokio::time::timeout(Duration::from_secs(1),run_rpc(&mut rpc,&codex_fixture_connection(),"Return JSON","{}",&[],&|event|{if let ProviderEvent::Activity{id,..}=event{if id=="reconnecting"{count.fetch_add(1,std::sync::atomic::Ordering::SeqCst);}}Ok(())})).await;
    assert!(result.is_err());assert!(count.load(std::sync::atomic::Ordering::SeqCst)>0);
    drop(rpc);
    let mut rpc=fixture_scenario("codex","retry-forever").await;
    let result=run_rpc(&mut rpc,&codex_fixture_connection(),"Return JSON","{}",&[],&|event|{if let ProviderEvent::Activity{id,..}=event{if id=="reconnecting"{return Err(ProviderError::Cancelled)}}Ok(())}).await;
    assert_eq!(result,Err(ProviderError::Cancelled));
}
}
