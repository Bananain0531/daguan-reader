//! Process-only bridge to the original trusted account and billing service.
//! No local identity/ledger, arbitrary URL, arbitrary headers, or provider API.
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{cookie::Jar, header, redirect::Policy, Client, Method, Url};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{collections::HashMap, io::Cursor, sync::{Arc, Mutex}, time::{Duration, Instant}};
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;
mod stream;
pub use stream::{StreamOpened, StreamRead};
use stream::{StreamLimits, StreamSlot};

const MAX_JSON_BYTES: usize = 8 * 1024 * 1024;
const MAX_QR_BYTES: usize = 10 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceStatus { pub configured: bool, pub origin: Option<String>, pub session_persistence: &'static str }
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceResponse { pub status: u16, pub body: String, pub content_type: &'static str }
impl ServiceResponse {
    fn json(status: u16, value: Value) -> Self { Self { status, body: value.to_string(), content_type: "application/json; charset=utf-8" } }
}
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct ServiceError { pub code: &'static str, pub message: &'static str, pub status: u16 }
impl ServiceError {
    pub fn forbidden() -> Self { Self::new("forbidden", "此窗口不能使用账号服务。", 403) }
    fn new(code: &'static str, message: &'static str, status: u16) -> Self { Self { code, message, status } }
    fn unavailable() -> Self { Self::new("service_unavailable", "账号服务暂时无法连接，请稍后重试。", 503) }
    fn cancelled() -> Self { Self::new("request_cancelled", "请求已取消；写入结果请重新查询，勿自动重复提交。", 499) }
    fn response(self) -> ServiceResponse { ServiceResponse::json(self.status, json!({"error":self.message,"code":self.code})) }
}
#[derive(Clone, Debug, Serialize)]
pub struct CancellationResult { pub cancelled: bool }
struct Pending { token: CancellationToken, clears_session_on_cancel: bool, nonce:u64 }
struct SessionState { generation: u64, client: Client, pending: HashMap<String, Pending>, pre_cancelled: HashMap<String, Instant>, next_nonce:u64, streams:HashMap<String,StreamSlot>, closed_streams:HashMap<String,(ServiceError,Instant)> }
pub struct AccountService { origin: Option<Url>, state: Arc<Mutex<SessionState>>, stream_limits:StreamLimits,
    #[cfg(test)] eof_pause:Mutex<Option<(Arc<tokio::sync::Notify>,Arc<tokio::sync::Notify>)>>,
}
struct PendingGuard { state: Arc<Mutex<SessionState>>, id: String, nonce:u64, armed:bool }
impl Drop for PendingGuard {
    fn drop(&mut self) { if !self.armed{return;} if let Ok(mut state) = self.state.lock() { if state.pending.get(&self.id).is_some_and(|p|p.nonce==self.nonce) {if let Some(pending) = state.pending.remove(&self.id) { pending.token.cancel(); }} } }
}
fn session_client() -> Result<Client, ServiceError> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    Client::builder().cookie_provider(Arc::new(Jar::default()))
        .redirect(Policy::none()).retry(reqwest::retry::never()).no_proxy().referer(false).http1_only()
        .connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(30))
        .build().map_err(|_| ServiceError::unavailable())
}
fn validated_origin(raw: &str, allow_debug_loopback: bool) -> Result<Url, ServiceError> {
    let invalid = || ServiceError::new("invalid_service_origin", "账号服务地址配置无效。", 503);
    if raw.is_empty() || raw.trim() != raw || raw.contains(['\\', '\r', '\n', '\t']) { return Err(invalid()); }
    let url = Url::parse(raw).map_err(|_| invalid())?;
    let authority = raw.split_once("://").ok_or_else(invalid)?.1;
    if authority.split_once('/').is_some_and(|(_, suffix)| !suffix.is_empty()) { return Err(invalid()); }
    let loopback = allow_debug_loopback && cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1");
    if (url.scheme() != "https" && !loopback) || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some()
        || url.path() != "/" || url.query().is_some() || url.fragment().is_some() { return Err(invalid()); }
    Ok(url)
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum PathKind { Auth, Account, Billing, Wallet, SignOut, Provider, ProviderTest }
fn valid_id(id: &str) -> bool { !id.is_empty() && id.len() <= 160 && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b,b'-'|b'_'|b':')) }
// Decode the search value only. Route names and query keys remain exact.
fn valid_account_search(value: &str) -> bool {
    let mut input = value.bytes();
    let mut decoded = Vec::with_capacity(value.len());
    while let Some(byte) = input.next() {
        let byte = match byte {
            b'%' => {
                let Some(high) = input.next().and_then(|b| char::from(b).to_digit(16)) else { return false; };
                let Some(low) = input.next().and_then(|b| char::from(b).to_digit(16)) else { return false; };
                (high * 16 + low) as u8
            }
            b'+' => b' ',
            b if b.is_ascii_alphanumeric() || b"_.*!~'()-".contains(&b) => b,
            _ => return false,
        };
        decoded.push(byte);
    }
    std::str::from_utf8(&decoded).is_ok_and(|value|
        value.encode_utf16().count() <= 80 && !value.chars().any(char::is_control))
}
fn valid_account_query(query: &str) -> bool {
    if query.is_empty() || query.len() > 800 { return false; }
    let (mut saw_search, mut saw_page) = (false, false);
    for entry in query.split('&') {
        let Some((key, value)) = entry.split_once('=') else { return false; };
        match key {
            "q" if !saw_search && valid_account_search(value) => saw_search = true,
            "page" if !saw_page && !value.is_empty() && value.len() <= 6
                && !value.starts_with('0') && value.bytes().all(|b| b.is_ascii_digit()) => saw_page = true,
            _ => return false,
        }
    }
    true
}
fn allowed_path(path: &str, method: &str) -> Option<PathKind> {
    if method == "GET" {
        if let Some(query) = path.strip_prefix("/api/admin/accounts?") {
            return valid_account_query(query).then_some(PathKind::Billing);
        }
    }
    if method=="GET" {
        if let Some(amount)=path.strip_prefix("/api/wallet/recharge-preview?amountMicros=") {
            if !amount.is_empty() && amount.len()<=13 && !amount.starts_with('0') && amount.bytes().all(|byte|byte.is_ascii_digit()) {
                if let Ok(value)=amount.parse::<u64>() { if value<=1_000_000_000_000 && value%10_000==0 {return Some(PathKind::Billing);} }
            }
            return None;
        }
    }
    // The fixed query form used by the original explicit clear-all UI. No
    // arbitrary query, encoding, alternate order or extra key is accepted.
    if path=="/api/analysis/provider?scope=all"&&method=="DELETE"{return Some(PathKind::Provider);}
    if path.len() > 400 || !path.starts_with('/') || path.contains(['%', '?', '#', '\\']) || path.contains("..") || path.contains("//") { return None; }
    match (method, path) {
        ("GET", "/api/account") => return Some(PathKind::Account),
        ("GET"|"PUT"|"PATCH"|"DELETE", "/api/analysis/provider") => return Some(PathKind::Provider),
        ("POST", "/api/analysis/provider") => return Some(PathKind::ProviderTest),
        ("GET", "/api/auth/get-session") => return Some(PathKind::Auth),
        ("POST", "/api/auth/sign-out") => return Some(PathKind::SignOut),
        ("POST", "/api/auth/sign-up/username" | "/api/auth/sign-in/username" | "/api/auth/sign-in/email" | "/api/auth/update-user" | "/api/auth/complete-password-reset") => return Some(PathKind::Auth),
        ("GET", "/api/wallet") => return Some(PathKind::Wallet),
        ("GET", "/api/skins") => return Some(PathKind::Billing),
        ("GET", "/api/admin/accounts" | "/api/admin/reconciliations") => return Some(PathKind::Billing),
        ("POST", "/api/wallet/recharges") => return Some(PathKind::Billing),
        _ => {}
    }
    let parts: Vec<_> = path.split('/').collect();
    match parts.as_slice() {
        ["", "api", "skins", "jiangnan-mist" | "qinglv-mountains", "download"] if method == "GET" => Some(PathKind::Billing),
        ["", "api", "skins", "jiangnan-mist" | "qinglv-mountains", "purchase"] if method == "POST" => Some(PathKind::Billing),
        ["", "api", "admin", "accounts", id, "usage"] if method == "GET" && valid_id(id) => Some(PathKind::Wallet),
        ["", "api", "admin", "accounts", id, "credit" | "revoke" | "close" | "reset-password"] if method == "POST" && valid_id(id) => Some(PathKind::Billing),
        ["", "api", "admin", "recharges", id, "approve" | "reject"] if method == "POST" && valid_id(id) => Some(PathKind::Billing),
        ["", "api", "admin", "reconciliations", id, "preview" | "settle" | "release"] if method == "POST" && valid_id(id) => Some(PathKind::Billing),
        _ => None,
    }
}
fn validate_body(method: &str, kind: PathKind, body: Option<&str>) -> Result<(), ServiceError> {
    if method == "GET" || method=="DELETE" {
        return if body.is_some() { Err(ServiceError::new("invalid_body", "读取请求不能带请求内容。", 400)) } else { Ok(()) };
    }
    let body = body.ok_or_else(|| ServiceError::new("invalid_body", "账号操作需要 JSON 请求内容。", 400))?;
    let too_large = if matches!(kind, PathKind::Auth | PathKind::SignOut) { body.len() > 16_000 }
        else if matches!(kind,PathKind::Provider|PathKind::ProviderTest){body.len()>8_000}
        else { body.len() > 32_000 || body.encode_utf16().count() > 8_000 };
    if too_large { return Err(ServiceError::new("body_too_large", "请求内容过长。", 413)); }
    if !serde_json::from_str::<Value>(body).map(|v| v.is_object()).unwrap_or(false) { return Err(ServiceError::new("invalid_body", "请求内容必须是 JSON 对象。", 400)); }
    Ok(())
}
fn request_id_valid(id: &str) -> bool { (8..=128).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b,b'-'|b'_')) }
fn rotate_session(state: &mut SessionState) -> Result<(), ServiceError> {
    let replacement = session_client()?;
    state.generation = state.generation.wrapping_add(1);
    state.client = replacement;
    for pending in state.pending.values() { pending.token.cancel(); }
    let streams:Vec<_>=state.streams.iter().map(|(id,slot)|(id.clone(),slot.nonce)).collect();
    for(id,nonce)in streams {stream::close_stream(state,&id,nonce,Some(ServiceError::cancelled()));}
    Ok(())
}
impl AccountService {
    /// The runtime passes only a compiled option_env!, never renderer input.
    pub fn new(origin: Option<&str>, allow_debug_loopback: bool) -> Result<Self, ServiceError> {
        let origin = origin.map(|raw| validated_origin(raw, allow_debug_loopback)).transpose()?;
        Ok(Self { origin, state: Arc::new(Mutex::new(SessionState { generation:0, client:session_client()?, pending:HashMap::new(),pre_cancelled:HashMap::new(),next_nonce:0,streams:HashMap::new(),closed_streams:HashMap::new() })),stream_limits:StreamLimits::default(),
            #[cfg(test)] eof_pause:Mutex::new(None),
        })
    }
    pub fn status(&self) -> ServiceStatus {
        ServiceStatus { configured:self.origin.is_some(), origin:self.origin.as_ref().map(|url|url.origin().ascii_serialization()), session_persistence:"process" }
    }
    /// Retire every native cookie and pending response locally, without a network request.
    pub fn clear_local_session(&self) -> Result<bool, ServiceError> {
        let mut state = self.state.lock().map_err(|_| ServiceError::unavailable())?;
        rotate_session(&mut state)?;
        Ok(true)
    }
    pub fn cancel(&self, request_id: &str) -> Result<CancellationResult, ServiceError> {
        if !request_id_valid(request_id) { return Err(ServiceError::new("invalid_request_id", "请求标识无效。", 400)); }
        let mut state = self.state.lock().map_err(|_| ServiceError::unavailable())?;
        state.pre_cancelled.retain(|_,at|at.elapsed()<Duration::from_secs(60));
        if let Some((token, clears_session,nonce)) = state.pending.get(request_id).map(|p|(p.token.clone(),p.clears_session_on_cancel,p.nonce)) {
            token.cancel();
            stream::close_stream(&mut state,request_id,nonce,Some(ServiceError::cancelled()));
            // Set-Cookie can arrive before an aborted login body. Retire that jar.
            if clears_session { rotate_session(&mut state)?; }
            return Ok(CancellationResult{cancelled:true});
        }
        // AbortSignal can arrive before an async command starts polling. Keep a
        // small bounded tombstone so it cannot later send the cancelled request.
        if state.pre_cancelled.len()>=256 {
            if let Some(oldest)=state.pre_cancelled.iter().min_by_key(|(_,at)|**at).map(|(id,_)|id.clone()){state.pre_cancelled.remove(&oldest);}
        }
        state.pre_cancelled.insert(request_id.to_owned(),Instant::now());
        Ok(CancellationResult{cancelled:false})
    }
    pub async fn request(&self, path:String, method:String, body:Option<Zeroizing<String>>, request_id:String) -> ServiceResponse {
        match self.request_inner(path,method,body,request_id).await { Ok(response)=>response, Err(error)=>error.response() }
    }
    async fn request_inner(&self, path:String, method:String, body:Option<Zeroizing<String>>, request_id:String) -> Result<ServiceResponse,ServiceError> {
        if !request_id_valid(&request_id) { return Err(ServiceError::new("invalid_request_id", "请求标识无效。", 400)); }
        let kind = allowed_path(&path,&method).ok_or_else(||ServiceError::new("path_not_allowed", "此账号或账务操作未开放。", 400))?;
        validate_body(&method,kind,body.as_ref().map(|value|value.as_str()))?;
        let origin = self.origin.as_ref().ok_or_else(||ServiceError::new("service_not_configured", "此 App 尚未配置独立账号服务，暂不能登录或使用钱包。", 503))?;
        let (client,generation,token,nonce) = {
            let mut state = self.state.lock().map_err(|_|ServiceError::unavailable())?;
            state.pre_cancelled.retain(|_,at|at.elapsed()<Duration::from_secs(60));
            if state.pre_cancelled.remove(&request_id).is_some(){return Err(ServiceError::cancelled());}
            if state.pending.contains_key(&request_id) { return Err(ServiceError::new("duplicate_request_id", "该请求正在处理中。", 409)); }
            if state.pending.len()>=64 { return Err(ServiceError::new("too_many_requests", "请求较多，请稍后重试。", 429)); }
            let client = state.client.clone();
            if kind==PathKind::SignOut { rotate_session(&mut state)?; }
            let token=CancellationToken::new(); let generation=state.generation;
            state.next_nonce=state.next_nonce.checked_add(1).ok_or_else(ServiceError::unavailable)?;let nonce=state.next_nonce;
            state.pending.insert(request_id.clone(),Pending{token:token.clone(),clears_session_on_cancel:kind==PathKind::Auth && method=="POST",nonce});
            (client,generation,token,nonce)
        };
        let _guard=PendingGuard{state:Arc::clone(&self.state),id:request_id,nonce,armed:true};
        let operation=self.perform(&client,origin,&path,&method,body,kind);
        // Original connection/vision tests have a 45s provider timeout. A 90s
        // transport bound lets that authoritative result return, without any
        // retries or change to paid-assist streaming limits.
        let total_timeout=if kind==PathKind::ProviderTest{Duration::from_secs(90)}else{Duration::from_secs(40)};
        let result=tokio::select! {
            biased;
            _=token.cancelled()=>Err(ServiceError::cancelled()),
            result=tokio::time::timeout(total_timeout,operation)=>match result {Ok(value)=>value,Err(_)=>Err(ServiceError::unavailable())},
        };
        if result.is_err() && method=="POST" && (path.starts_with("/api/auth/sign-in/") || path.starts_with("/api/auth/sign-up/")) {
            // reqwest commits Set-Cookie at response headers. A failed/truncated
            // login body must not leave a hidden successful native session.
            // Never let an old request retire a newer sign-out/login generation.
            let mut state=self.state.lock().map_err(|_|ServiceError::unavailable())?;
            if state.generation==generation {rotate_session(&mut state)?;}
        }
        let response=result?;
        if self.state.lock().map_err(|_|ServiceError::unavailable())?.generation!=generation { return Err(ServiceError::cancelled()); }
        Ok(response)
    }
    async fn perform(&self,client:&Client,origin:&Url,path:&str,method:&str,body:Option<Zeroizing<String>>,kind:PathKind)->Result<ServiceResponse,ServiceError>{
        let target=origin.join(path).map_err(|_|ServiceError::unavailable())?;
        let verb=match method{"GET"=>Method::GET,"POST"=>Method::POST,"PUT"=>Method::PUT,"PATCH"=>Method::PATCH,"DELETE"=>Method::DELETE,_=>return Err(ServiceError::new("method_not_allowed","此请求方法未开放。",400))};
        let mut request=client.request(verb,target)
            .header(header::ORIGIN,origin.origin().ascii_serialization()).header(header::ACCEPT,"application/json");
        if kind==PathKind::ProviderTest{request=request.timeout(Duration::from_secs(90));}
        if let Some(body)=body { request=request.header(header::CONTENT_TYPE,"application/json").body(body.as_str().to_owned()); }
        let response=request.send().await.map_err(|_|ServiceError::unavailable())?;
        if response.status().is_redirection(){return Err(ServiceError::new("redirect_rejected","账号服务返回了不允许的重定向。",502));}
        let status=response.status().as_u16();
        let content_type=response.headers().get(header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).unwrap_or("");
        if !content_type.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("application/json") {return Err(ServiceError::new("invalid_service_response","账号服务未返回有效 JSON。",502));}
        let raw=Zeroizing::new(String::from_utf8(read_limited(response,MAX_JSON_BYTES).await?).map_err(|_|ServiceError::new("invalid_service_response","账号服务返回内容无效。",502))?);
        let value:Value=serde_json::from_str(raw.as_str()).map_err(|_|ServiceError::new("invalid_service_response","账号服务返回内容无效。",502))?;
        let body=match kind {
            PathKind::Auth|PathKind::SignOut=>sanitized_auth(value).to_string(),
            PathKind::Wallet if (200..300).contains(&status)=>self.wallet_with_safe_qr(client,origin,value).await?.to_string(),
            // Preserve normalized AccountStatus and complete billing payloads.
            _=>raw.as_str().to_owned(),
        };
        Ok(ServiceResponse{status,body,content_type:"application/json; charset=utf-8"})
    }
    async fn wallet_with_safe_qr(&self,client:&Client,origin:&Url,mut value:Value)->Result<Value,ServiceError>{
        let Some(recharge)=value.get_mut("recharge").and_then(Value::as_object_mut) else{return Ok(value);};
        let source=recharge.get("qrUrl").and_then(Value::as_str).map(str::to_owned);
        let image=if let Some(source)=source {match qr_url(origin,&source){Some(url)=>fetch_qr(client,url).await.ok(),None=>None}}else{None};
        match image {
            Some(image)=>{recharge.insert("qrUrl".into(),Value::String(image));}
            None=>{
                recharge.insert("qrUrl".into(),Value::Null);
                let original=recharge.get("instructions").and_then(Value::as_str).unwrap_or("").chars().take(1500).collect::<String>();
                recharge.insert("instructions".into(),Value::String(format!("服务端收款二维码未配置或无法安全读取，请联系管理员核实。充值仍需人工审核。 {original}")));
            }
        }
        Ok(value)
    }
}
async fn read_limited(mut response:reqwest::Response,maximum:usize)->Result<Vec<u8>,ServiceError>{
    if response.content_length().is_some_and(|size|size>maximum as u64){return Err(ServiceError::new("response_too_large","账号服务返回内容过大。",502));}
    let mut bytes=Vec::new();
    while let Some(chunk)=response.chunk().await.map_err(|_|ServiceError::unavailable())? {
        if bytes.len().saturating_add(chunk.len())>maximum{return Err(ServiceError::new("response_too_large","账号服务返回内容过大。",502));}
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
fn sanitized_auth(value:Value)->Value{
    if value.is_null(){return Value::Null;}
    let mut output=Map::new();
    for key in ["error","code","errorCode","message"] {if let Some(value)=value.get(key).filter(|v|v.is_string()){output.insert(key.into(),value.clone());}}
    for key in ["success","ok"] {if let Some(value)=value.get(key).filter(|v|v.is_boolean()){output.insert(key.into(),value.clone());}}
    if let Some(user)=value.get("user") {
        if user.is_null(){output.insert("user".into(),Value::Null);}
        else if let Some(user)=user.as_object(){
            let mut basic=Map::new();
            for key in ["id","name","email","username"]{if let Some(value)=user.get(key).filter(|v|v.is_string()||v.is_null()){basic.insert(key.into(),value.clone());}}
            if let Some(value)=user.get("emailVerified").filter(|v|v.is_boolean()){basic.insert("emailVerified".into(),value.clone());}
            output.insert("user".into(),Value::Object(basic));
        }
    }
    Value::Object(output)
}
fn qr_url(origin:&Url,source:&str)->Option<Url>{
    if source.len()>512 || source.contains(['?','#','%','\\']) || source.contains(".."){return None;}
    let target=if source.starts_with('/') && !source.starts_with("//"){origin.join(source).ok()?}else{Url::parse(source).ok()?};
    if target.origin()!=origin.origin() || !target.username().is_empty() || target.password().is_some() || target.query().is_some() || target.fragment().is_some(){return None;}
    let filename=target.path().strip_prefix('/')?;if filename.contains('/'){return None;}
    let(stem,extension)=filename.rsplit_once('.')?;if !matches!(extension,"png"|"jpg"|"jpeg"){return None;}
    if stem!="payment-qr"{let suffix=stem.strip_prefix("payment-qr-")?;if !(8..=64).contains(&suffix.len())||!suffix.bytes().all(|b|b.is_ascii_hexdigit()){return None;}}
    Some(target)
}
async fn fetch_qr(client:&Client,target:Url)->Result<String,ServiceError>{
    let response=client.get(target).header(header::ACCEPT,"image/png,image/jpeg").send().await.map_err(|_|ServiceError::unavailable())?;
    if !response.status().is_success(){return Err(ServiceError::unavailable());}
    let mime=response.headers().get(header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).unwrap_or("").split(';').next().unwrap_or("").trim().to_owned();
    if mime!="image/png"&&mime!="image/jpeg"{return Err(ServiceError::unavailable());}
    let bytes=read_limited(response,MAX_QR_BYTES).await?;
    tokio::task::spawn_blocking(move||{
        let format=image::guess_format(&bytes).map_err(|_|ServiceError::unavailable())?;
        if !((format==image::ImageFormat::Png&&mime=="image/png")||(format==image::ImageFormat::Jpeg&&mime=="image/jpeg")){return Err(ServiceError::unavailable());}
        let mut reader=image::ImageReader::with_format(Cursor::new(&bytes),format);
        let mut limits=image::Limits::default();limits.max_image_width=Some(8192);limits.max_image_height=Some(8192);limits.max_alloc=Some(64*1024*1024);reader.limits(limits);
        let image=reader.decode().map_err(|_|ServiceError::unavailable())?;if image.width()<64||image.height()<64{return Err(ServiceError::unavailable());}
        Ok(format!("data:{mime};base64,{}",STANDARD.encode(bytes)))
    }).await.map_err(|_|ServiceError::unavailable())?
}

#[cfg(test)]
mod tests;
