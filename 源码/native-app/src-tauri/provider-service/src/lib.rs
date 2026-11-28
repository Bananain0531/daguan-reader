mod balance;
mod credentials;
mod connections;
mod agents;
mod web_search;
pub use web_search::{request as web_request, WebRequest, WebResult, WebSource};
pub use connections::profile_target;
pub use agents::{status as agent_status, login as agent_login, logout as agent_logout, valid_login_url, AgentStatus, LoginEvent};
pub use balance::{account_balance, AccountBalance};
#[cfg(any(target_os = "android", test))]
pub mod android_credentials;
#[cfg(any(target_os = "android", test))]
mod android_tls;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

const ENDPOINT: &str = "https://api.deepseek.com/chat/completions";
const MAX_WIRE_BYTES: usize = 2_000_000;
const MAX_IMAGE_WIRE_BYTES: usize = 5_600_000;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(88);
const PREPROCESS_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProviderError {
    Forbidden,
    InvalidRequest,
    InvalidKey,
    MissingKey,
    CredentialStore,
    Unavailable,
    Timeout,
    Cancelled,
    ResponseTooLarge,
    OutputBackpressure,
    Interrupted,
    Busy,
    AgentUnavailable,
    AgentSignedOut,
    AgentFailed,
    RateLimited,
    UsageLimitExceeded,
    RequestBudgetExceeded,
    ContextTooLong,
    ServiceBusy,
    UnsupportedPlatform,
    UnsupportedCapability,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum CompletionTask { Preprocess }

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CompletionRequest {
    task: Option<CompletionTask>,
    connection: Option<connections::Connection>,
    model: String,
    system: String,
    prompt: String,
    images: Vec<Image>,
    thinking: bool,
    stream: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Image {
    context: String,
    data_url: String,
}

impl CompletionRequest {
    fn timeout(&self) -> Duration {
        match self.task { Some(CompletionTask::Preprocess) => PREPROCESS_TIMEOUT, None => REQUEST_TIMEOUT }
    }
    pub fn is_default_connection(&self) -> bool {self.connection.is_none()}
    fn into_body(self) -> Result<Value, ProviderError> {
        if (self.connection.is_none() && self.model != "deepseek-flash")
            || self.system.is_empty()
            || self.system.len() > 80_000
            || self.prompt.is_empty()
            || self.prompt.len() > 1_250_000
            || self.images.len() > 3
        {
            return Err(ProviderError::InvalidRequest);
        }

        if let Some(connection)=&self.connection {
            connection.validate()?;
            if connection.model!=self.model {return Err(ProviderError::InvalidRequest)}
            if !self.images.is_empty()&&!connection.vision {return Err(ProviderError::UnsupportedCapability)}
        }
        let user = if self.images.is_empty() {
            Value::String(self.prompt)
        } else {
            let mut total_bytes = 0;
            let mut parts = vec![json!({ "type": "text", "text": self.prompt })];
            for image in self.images {
                total_bytes += image.data_url.len();
                if image.context.len() > 4000
                    || total_bytes > MAX_IMAGE_WIRE_BYTES
                    || !valid_inline_image(&image.data_url)
                {
                    return Err(ProviderError::InvalidRequest);
                }
                parts.push(json!({ "type": "text", "text": image.context }));
                parts.push(json!({ "type": "image_url", "image_url": { "url": image.data_url } }));
            }
            Value::Array(parts)
        };

        let mut body = json!({
            "model": self.model,
            "messages": [
                { "role": "system", "content": self.system },
                { "role": "user", "content": user }
            ],
            "response_format": { "type": "json_object" },
            "thinking": { "type": if self.thinking { "enabled" } else { "disabled" } },
            "stream": self.stream,
        });
        if self.stream {
            body["stream_options"] = json!({ "include_usage": true });
        }
        if let Some(connection)=self.connection {
            let object=body.as_object_mut().ok_or(ProviderError::InvalidRequest)?;
            object.remove("thinking");
            if !connection.json_mode {object.remove("response_format");}
        }
        Ok(body)
    }
}

fn valid_inline_image(url: &str) -> bool {
    let Some((prefix, data)) = url.split_once(',') else {
        return false;
    };
    matches!(prefix, "data:image/png;base64" | "data:image/jpeg;base64")
        && !data.is_empty()
        && data.len() % 4 == 0
        && data.trim_end_matches('=').bytes().all(|byte|
            byte.is_ascii_alphanumeric() || byte == b'+' || byte == b'/')
        && data.len() - data.trim_end_matches('=').len() <= 2
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum ProviderEvent {
    Started,
    Headers { status: u16, content_type: String, retry_after: Option<String>, request_id: Option<String> },
    Chunk { bytes: Vec<u8> },
    Activity { kind: String, id: String, text: String, operation: String },
    Finished { error: Option<ProviderError> },
}

static CLIENT: OnceLock<Result<reqwest::Client, ProviderError>> = OnceLock::new();
#[derive(Default)]
struct RequestRegistry {
    active: HashMap<String, CancellationToken>,
    cancelled_before_start: HashMap<String, Instant>,
}

static REQUESTS: LazyLock<Mutex<RequestRegistry>> =
    LazyLock::new(|| Mutex::new(RequestRegistry::default()));
static ACTIVE: Semaphore = Semaphore::const_new(3);

pub fn https_client_builder() -> reqwest::ClientBuilder {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = reqwest::Client::builder();
    #[cfg(target_os = "android")]
    let builder = android_tls::configure(builder);
    builder.https_only(true)
}

fn client() -> Result<&'static reqwest::Client, ProviderError> {
    CLIENT
        .get_or_init(|| {
            https_client_builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .retry(reqwest::retry::never())
                .referer(false)
                .connect_timeout(Duration::from_secs(12))
                .build()
                .map_err(|_| ProviderError::Unavailable)
        })
        .as_ref()
        .map_err(|error| *error)
}

pub fn key_status(app_id: &str) -> Result<bool, ProviderError> {
    Ok(credentials::read(app_id)?.is_some())
}

pub fn key_save(app_id: &str, key: Zeroizing<String>) -> Result<(), ProviderError> {
    credentials::save(app_id, key)
}

pub fn key_remove(app_id: &str) -> Result<(), ProviderError> {
    credentials::remove(app_id)
}

fn authorization(
    app_id: &str,
    edition_key: Option<Zeroizing<Vec<u8>>>,
) -> Result<reqwest::header::HeaderValue, ProviderError> {
    let key = credentials::read(app_id)?.or(edition_key).ok_or(ProviderError::MissingKey)?;
    let mut auth = Zeroizing::new(Vec::with_capacity(7 + key.len()));
    auth.extend_from_slice(b"Bearer ");
    auth.extend_from_slice(&key);
    let mut header = reqwest::header::HeaderValue::from_bytes(&auth)
        .map_err(|_| ProviderError::InvalidKey)?;
    header.set_sensitive(true);
    Ok(header)
}

struct RequestGuard(String);

impl Drop for RequestGuard {
    fn drop(&mut self) {
        if let Ok(mut requests) = REQUESTS.lock() {
            requests.active.remove(&self.0);
        }
    }
}

fn valid_request_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
}

pub fn cancel(request_id: &str) {
    if !valid_request_id(request_id) {
        return;
    }
    if let Ok(mut requests) = REQUESTS.lock() {
        if let Some(token) = requests.active.get(request_id) {
            token.cancel();
        } else {
            // IPC can dispatch cancellation before the async request registers.
            requests.cancelled_before_start.retain(|_, seen| seen.elapsed() < REQUEST_TIMEOUT);
            if requests.cancelled_before_start.len() < 128 {
                requests.cancelled_before_start.insert(request_id.into(), Instant::now());
            }
        }
    }
}

pub async fn request(
    app_id: &str,
    request_id: String,
    request: CompletionRequest,
    edition_key: Option<Zeroizing<Vec<u8>>>,
    emit: impl Fn(ProviderEvent) -> Result<(), ProviderError>,
) -> Result<(), ProviderError> {
    if !valid_request_id(&request_id) {
        return Err(ProviderError::InvalidRequest);
    }

    let cancel = CancellationToken::new();
    {
        let mut requests = REQUESTS.lock().map_err(|_| ProviderError::Unavailable)?;
        if requests.cancelled_before_start.remove(&request_id).is_some_and(|seen| seen.elapsed() < REQUEST_TIMEOUT) {
            return Err(ProviderError::Cancelled);
        }
        if requests.active.len() >= 20 || requests.active.contains_key(&request_id) {
            return Err(ProviderError::Busy);
        }
        requests.active.insert(request_id.clone(), cancel.clone());
    }
    let _registration = RequestGuard(request_id);

    let timeout = request.timeout();
    run_with_deadline(&cancel, timeout, perform(app_id, request, edition_key, emit)).await
}

async fn run_with_deadline<T>(
    cancel: &CancellationToken,
    timeout: Duration,
    operation: impl std::future::Future<Output = Result<T, ProviderError>>,
) -> Result<T, ProviderError> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(ProviderError::Cancelled),
        result = tokio::time::timeout(timeout, operation) => {
            result.map_err(|_| ProviderError::Timeout)?
        }
    }
}

async fn perform(
    app_id: &str,
    request: CompletionRequest,
    edition_key: Option<Zeroizing<Vec<u8>>>,
    emit: impl Fn(ProviderEvent) -> Result<(), ProviderError>,
) -> Result<(), ProviderError> {
    let connection=request.connection.clone();
    if let Some(connection)=&connection {
        connection.validate()?;
        if connection.is_agent() {
            if request.model!=connection.model||request.system.is_empty()||request.system.len()>80000||request.prompt.is_empty()||request.prompt.len()>1250000||request.images.len()>3 {return Err(ProviderError::InvalidRequest)}
            if !request.images.is_empty()&&!connection.vision {return Err(ProviderError::UnsupportedCapability)}
            if request.images.iter().any(|image|image.context.len()>4000||!valid_inline_image(&image.data_url))||request.images.iter().map(|i|i.data_url.len()).sum::<usize>()>MAX_IMAGE_WIRE_BYTES {return Err(ProviderError::InvalidRequest)}
            let _permit=ACTIVE.acquire().await.map_err(|_|ProviderError::Unavailable)?;
            return agents::run(app_id,connection,&request.system,&request.prompt,&request.images,&emit).await;
        }
    }
    let body = request.into_body()?;
    let _permit = ACTIVE.acquire().await.map_err(|_| ProviderError::Unavailable)?;
    let outbound = client()?
        .post(connection.as_ref().map(|c|c.endpoint.as_str()).unwrap_or(ENDPOINT))
        .header(reqwest::header::AUTHORIZATION, authorization(&profile_target(app_id,connection.as_ref().map(|c|c.id.as_str()))?, if connection.is_none(){edition_key}else{None})?)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(serde_json::to_vec(&body).map_err(|_| ProviderError::InvalidRequest)?);
    drop(body);

    emit(ProviderEvent::Started)?;
    let mut response = outbound.send().await.map_err(|error| {
        if error.is_timeout() { ProviderError::Timeout } else { ProviderError::Unavailable }
    })?;
    let header_text = |name: &str, max: usize| {
        response.headers().get(name)?.to_str().ok()
            .filter(|value| value.len() <= max)
            .map(str::to_owned)
    };
    let content_type = if header_text("content-type", 120)
        .is_some_and(|value| value.to_ascii_lowercase().starts_with("text/event-stream"))
    {
        "text/event-stream"
    } else {
        "application/json"
    };
    emit(ProviderEvent::Headers {
        status: response.status().as_u16(),
        content_type: content_type.into(),
        retry_after: header_text("retry-after", 100),
        request_id: header_text("x-request-id", 120),
    })?;
    if !response.status().is_success() {
        return Ok(());
    }

    let mut size = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| ProviderError::Interrupted)? {
        size += chunk.len();
        if size > MAX_WIRE_BYTES {
            return Err(ProviderError::ResponseTooLarge);
        }
        for bytes in chunk.chunks(32768) {
            emit(ProviderEvent::Chunk { bytes: bytes.to_vec() })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(model: &str, image: &str) -> CompletionRequest {
        CompletionRequest {
            task: None,
            connection: None,
            model: model.into(),
            system: "Return JSON.".into(),
            prompt: "{}".into(),
            images: vec![Image { context: "Page 1".into(), data_url: image.into() }],
            thinking: false,
            stream: true,
        }
    }

    #[test]
    fn preprocessing_deadline_is_explicit_and_not_sent_to_provider() {
        let mut request = body("deepseek-flash", "");
        request.images.clear();
        assert_eq!(request.timeout(), Duration::from_secs(88));
        request.task = Some(CompletionTask::Preprocess);
        assert_eq!(request.timeout(), Duration::from_secs(300));
        let outbound = request.into_body().unwrap();
        assert!(outbound.get("task").is_none());
        let valid = json!({"task":"preprocess","model":"deepseek-flash","system":"Return JSON","prompt":"{}","images":[],"thinking":true,"stream":false});
        assert_eq!(serde_json::from_value::<CompletionRequest>(valid.clone()).unwrap().timeout(), PREPROCESS_TIMEOUT);
        let mut invalid = valid;
        invalid["task"] = json!("unbounded");
        assert!(serde_json::from_value::<CompletionRequest>(invalid).is_err());
    }

    #[tokio::test]
    async fn provider_deadline_and_cancellation_drop_pending_work_without_retry() {
        let token = CancellationToken::new();
        let result: Result<(), _> = run_with_deadline(&token, Duration::from_millis(5), std::future::pending()).await;
        assert_eq!(result, Err(ProviderError::Timeout));
        let result = run_with_deadline(&token, Duration::from_secs(1), async {
            tokio::time::sleep(Duration::from_millis(15)).await;
            Ok(7)
        }).await;
        assert_eq!(result, Ok(7));
        token.cancel();
        let result = run_with_deadline(&token, PREPROCESS_TIMEOUT, async { Ok(9) }).await;
        assert_eq!(result, Err(ProviderError::Cancelled), "stop wins even when a response is ready");

        let token = CancellationToken::new();
        let stop = token.clone();
        tokio::spawn(async move {tokio::time::sleep(Duration::from_millis(5)).await;stop.cancel();});
        let before = Instant::now();
        let result: Result<(), _> = run_with_deadline(&token, PREPROCESS_TIMEOUT, std::future::pending()).await;
        assert_eq!(result, Err(ProviderError::Cancelled));
        assert!(before.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn constrains_model_and_inline_images() {
        assert!(matches!(body("unknown-model", "data:image/png;base64,AAAA").into_body(), Err(ProviderError::InvalidRequest)));
        assert!(matches!(body("deepseek-v4-pro", "data:image/png;base64,AAAA").into_body(), Err(ProviderError::InvalidRequest)));
        let mut text = body("deepseek-flash", "");
        text.images.clear();
        let text = text.into_body().unwrap();
        assert_eq!(text["model"], "deepseek-flash");
        assert!(text.get("max_tokens").is_none());
        assert!(matches!(body("deepseek-flash", "https://example.test/image").into_body(), Err(ProviderError::InvalidRequest)));
        let value = body("deepseek-flash", "data:image/png;base64,AAAA").into_body().unwrap();
        assert_eq!(value["messages"][1]["content"][2]["image_url"]["url"], "data:image/png;base64,AAAA");
        assert_eq!(value["stream_options"]["include_usage"], true);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn cancellation_received_before_registration_never_starts_request() {
        let id = "79fc3774-5950-4d2a-9835-1ea7e51d0300";
        cancel(id);
        let result = request(
            "com.transight.synthetic-provider-test",
            id.into(),
            body("deepseek-flash", "data:image/png;base64,AAAA"),
            None,
            |_| panic!("cancelled request must not emit provider events"),
        )
        .await;
        assert_eq!(result, Err(ProviderError::Cancelled));
    }

    #[cfg(windows)]
    #[test]
    fn windows_credential_lifecycle_uses_isolated_target() {
        let target = format!("com.transight.synthetic-provider-test.{}", std::process::id());
        assert!(!key_status(&target).unwrap());
        key_save(&target, Zeroizing::new("synthetic-not-a-provider-key".into())).unwrap();
        let stored = credentials::read(&target);
        key_remove(&target).unwrap();
        assert_eq!(stored.unwrap().as_deref().map(Vec::as_slice), Some(b"synthetic-not-a-provider-key".as_slice()));
        assert!(!key_status(&target).unwrap());
    }
}
