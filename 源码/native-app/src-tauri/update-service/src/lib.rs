//! Signed release verification and explicit, verified package handoff.
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use fs2::FileExt;
use rand_core::{OsRng, RngCore};
use reqwest::{redirect::Policy, Client, Url};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, io::{Read, Write}, path::{Path, PathBuf}, sync::Mutex, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};

const MAX_ENVELOPE: usize = 65_536;
const MAX_PAYLOAD: usize = 40_960;
const MAX_TRUST_FILE: u64 = 4096;
const MAX_VALIDITY: u64 = 31 * 24 * 60 * 60;
const LINK_LIFETIME: Duration = Duration::from_secs(10 * 60);

#[derive(Clone, Debug)]
pub struct RunningRelease {
    pub version: String,
    pub app_id: String,
    pub platform: String,
    pub channel: String,
    pub data_version: u32,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateError { pub code: &'static str, pub message: &'static str }
impl UpdateError {
    fn new(code: &'static str, message: &'static str) -> Self { Self { code, message } }
    pub fn forbidden() -> Self { Self::new("forbidden", "此窗口不能操作更新入口。") }
    fn storage() -> Self { Self::new("update_trust_unavailable", "无法核实本机的受信版本记录，已停止打开更新入口。") }
}
impl std::fmt::Display for UpdateError { fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.write_str(self.message) } }
impl std::error::Error for UpdateError {}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub configured: bool,
    pub current_version: String,
    pub platform: String,
    pub channel: String,
    pub data_version: u32,
    pub installation_supported: bool,
    pub message: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReleaseArtifact {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installer_type: Option<String>,
    pub release_page_url: String,
    pub file_name: String,
    pub sha256: String,
    pub size_bytes: u64,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    #[serde(flatten)] pub status: UpdateStatus,
    pub state: &'static str,
    pub available_version: Option<String>,
    pub notes: Option<String>,
    pub signature_verified: bool,
    pub package_verified: bool,
    pub artifact: Option<ReleaseArtifact>,
    pub check_token: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Envelope { schema_version: u32, payload: String, signature: String }
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReleaseManifest {
    schema_version: u32, app_id: String, version: String, channel: String, notes: String,
    min_data_version: u32, max_data_version: u32, published_at: u64, expires_at: u64,
    platforms: BTreeMap<String, ReleaseArtifact>,
}
struct Configuration { source: Url, release_origin: Url, key: VerifyingKey, key_id: String, client: Client }
#[derive(Clone)]
struct Candidate { artifact: ReleaseArtifact, version: String, token: String, url: String, checked_at: Instant, expires_at: u64 }
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TrustedVersion { schema_version: u32, app_id: String, platform: String, channel: String, key_id: String, highest_version: String }

pub struct UpdateService {
    running: RunningRelease,
    config: Option<Configuration>,
    app_data_dir: PathBuf,
    candidate: Mutex<Option<Candidate>>,
    check_lock: tokio::sync::Mutex<()>,
    transfer: Mutex<Option<download::Transfer>>,
}
fn now() -> Result<u64, UpdateError> { SystemTime::now().duration_since(UNIX_EPOCH).map(|value| value.as_secs()).map_err(|_| UpdateError::new("invalid_clock", "设备时间无法用于核实更新清单。")) }
fn parse_version(value: &str) -> Result<Version, UpdateError> {
    if value.len() > 128 { return Err(UpdateError::new("invalid_version", "更新版本格式无效。")); }
    Version::parse(value).map_err(|_| UpdateError::new("invalid_version", "更新版本格式无效。"))
}
fn network_url(raw: &str, debug: bool) -> Result<Url, UpdateError> {
    let bad = || UpdateError::new("invalid_update_source", "更新发布源或发行页地址不符合受信来源规则。");
    if raw.len() > 2048 || raw.trim() != raw || raw.contains(['\\', '\r', '\n']) { return Err(bad()); }
    let url = Url::parse(raw).map_err(|_| bad())?;
    let local = debug && cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1");
    if (url.scheme() != "https" && !local) || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() { return Err(bad()); }
    Ok(url)
}
fn reject_link(path: &Path) -> Result<(), UpdateError> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() { return Err(UpdateError::storage()); }
            #[cfg(windows)] { use std::os::windows::fs::MetadataExt; if meta.file_attributes() & 0x400 != 0 { return Err(UpdateError::storage()); } }
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(UpdateError::storage()),
    }
}
fn preserve_highest(app_data_dir: &Path, running: &RunningRelease, key_id: &str, incoming: &Version) -> Result<(), UpdateError> {
    // app_data_dir comes from the native OS API, never from renderer arguments.
    fs::create_dir_all(app_data_dir).map_err(|_| UpdateError::storage())?;
    let trusted_root = fs::canonicalize(app_data_dir).map_err(|_| UpdateError::storage())?;
    let directory = trusted_root.join("native-update-trust");reject_link(&directory)?;
    fs::create_dir_all(&directory).map_err(|_| UpdateError::storage())?;reject_link(&directory)?;
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt;fs::set_permissions(&directory, fs::Permissions::from_mode(0o700)).map_err(|_| UpdateError::storage())?; }
    let target = directory.join("highest-version-v1.json");
    let lock_path = directory.join("version.lock");
    reject_link(&lock_path)?;reject_link(&target)?;
    let lock = fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(lock_path).map_err(|_| UpdateError::storage())?;
    let started = Instant::now();
    loop {match lock.try_lock_exclusive() {Ok(()) => break, Err(error) if error.kind() == std::io::ErrorKind::WouldBlock && started.elapsed() < Duration::from_secs(5) => std::thread::sleep(Duration::from_millis(10)), Err(_) => return Err(UpdateError::storage())}}
    reject_link(&target)?;
    let previous = if target.exists() {
        let mut bytes = Vec::new();fs::File::open(&target).map_err(|_| UpdateError::storage())?.take(MAX_TRUST_FILE + 1).read_to_end(&mut bytes).map_err(|_| UpdateError::storage())?;
        if bytes.len() as u64 > MAX_TRUST_FILE { return Err(UpdateError::storage()); }
        let saved: TrustedVersion = serde_json::from_slice(&bytes).map_err(|_| UpdateError::storage())?;
        if saved.schema_version != 1 || saved.app_id != running.app_id || saved.platform != running.platform || saved.channel != running.channel || saved.key_id != key_id { return Err(UpdateError::new("update_trust_changed", "更新信任配置与已有版本记录不匹配，需要发行方核实密钥或渠道变更。")); }
        let version = parse_version(&saved.highest_version)?;
        if incoming.cmp_precedence(&version).is_lt() { return Err(UpdateError::new("rollback_rejected", "此清单低于本机已经核实的版本，已拒绝回退。")); }
        Some(version)
    } else {None};
    if previous.as_ref().is_some_and(|value| !incoming.cmp_precedence(value).is_gt()) { return Ok(()); }
    let saved = TrustedVersion {schema_version: 1, app_id: running.app_id.clone(), platform: running.platform.clone(), channel: running.channel.clone(), key_id: key_id.to_owned(), highest_version: incoming.to_string()};
    let mut staged = tempfile::NamedTempFile::new_in(&directory).map_err(|_| UpdateError::storage())?;
    staged.write_all(&serde_json::to_vec(&saved).map_err(|_| UpdateError::storage())?).map_err(|_| UpdateError::storage())?;
    staged.as_file().sync_all().map_err(|_| UpdateError::storage())?;
    staged.persist(&target).map_err(|_| UpdateError::storage())?;
    Ok(())
}

impl UpdateService {
    pub fn new(running: RunningRelease, manifest_url: Option<&str>, public_key_b64: Option<&str>, release_origin: Option<&str>, app_data_dir: PathBuf, allow_debug_loopback: bool) -> Result<Self, UpdateError> {
        parse_version(&running.version)?;
        if running.app_id.is_empty() || running.platform.is_empty() || !app_data_dir.is_absolute() { return Err(UpdateError::new("invalid_runtime", "无法核实当前 App 的更新身份。")); }
        let configured = [manifest_url, public_key_b64, release_origin].iter().filter(|value| value.is_some_and(|value| !value.is_empty())).count();
        let config = if configured == 0 {None} else {
            if configured != 3 { return Err(UpdateError::new("incomplete_update_config", "更新发布源、验签公钥与可信发行页来源需要同时配置。")); }
            let source = network_url(manifest_url.unwrap(), allow_debug_loopback)?;
            let release = network_url(release_origin.unwrap(), allow_debug_loopback)?;
            if release.path() != "/" { return Err(UpdateError::new("invalid_release_origin", "可信发行页来源只能配置完整 origin。")); }
            let bytes: [u8; 32] = STANDARD.decode(public_key_b64.unwrap()).map_err(|_| UpdateError::new("invalid_update_key", "更新验签公钥格式无效。"))?.try_into().map_err(|_| UpdateError::new("invalid_update_key", "更新验签公钥格式无效。"))?;
            let key = VerifyingKey::from_bytes(&bytes).map_err(|_| UpdateError::new("invalid_update_key", "更新验签公钥无效。"))?;
            if key.is_weak() { return Err(UpdateError::new("invalid_update_key", "更新验签公钥无效。")); }
            let _ = rustls::crypto::ring::default_provider().install_default();
            let client = Client::builder().redirect(Policy::none()).retry(reqwest::retry::never()).no_proxy().referer(false).connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(10)).build().map_err(|_| UpdateError::new("update_client_unavailable", "无法准备受信更新检查。"))?;
            Some(Configuration {source, release_origin: release, key, key_id: format!("{:x}", Sha256::digest(bytes)), client})
        };
        Ok(Self {running, config, app_data_dir, candidate: Mutex::new(None), check_lock: tokio::sync::Mutex::new(()), transfer: Mutex::new(None)})
    }
    pub fn status(&self) -> UpdateStatus {
        UpdateStatus {
            configured: self.config.is_some(), current_version:self.running.version.clone(),
            platform:self.running.platform.clone(), channel:self.running.channel.clone(), data_version:self.running.data_version,
            installation_supported:self.config.is_some() && cfg!(any(windows,target_os="android")),
            message:if self.config.is_some() {"更新源已配置；下载后将校验安装包，安装前需要确认并保存阅读数据。"} else {"更新发布源与验签公钥尚未配置。"}.to_owned(),
        }
    }
    fn result(&self, state: &'static str, version: Option<String>, notes: Option<String>, signature_verified: bool) -> UpdateCheck {
        UpdateCheck {status: self.status(), state, available_version: version, notes, signature_verified, package_verified: false, artifact: None, check_token: None}
    }
    pub async fn check(&self) -> Result<UpdateCheck, UpdateError> {
        let _check = self.check_lock.lock().await;
        {
            let transfer=self.transfer.lock().map_err(|_|UpdateError::storage())?;
            if transfer.as_ref().is_some_and(|t|t.blocks_check()) {return Err(UpdateError::new("update_busy","请先完成或取消当前更新操作。"));}
            *self.candidate.lock().map_err(|_| UpdateError::storage())? = None;
        }
        let Some(config) = &self.config else {return Ok(self.result("not_configured", None, None, false));};
        let mut response = config.client.get(config.source.clone()).header("Accept", "application/json").send().await.map_err(|_| UpdateError::new("update_network_failed", "无法连接更新发布源。"))?;
        if response.status().is_redirection() {return Err(UpdateError::new("update_redirect_rejected", "更新发布源返回了重定向，已拒绝。"));}
        if !response.status().is_success() {return Err(UpdateError::new("update_network_failed", "更新发布源暂时不可用。"));}
        if !response.headers().get("Content-Type").and_then(|value| value.to_str().ok()).is_some_and(|value| value.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("application/json")) {return Err(UpdateError::new("invalid_manifest", "发布源未返回 JSON 签名清单。"));}
        if response.content_length().is_some_and(|length| length > MAX_ENVELOPE as u64) {return Err(UpdateError::new("manifest_too_large", "更新清单超过允许大小。"));}
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| UpdateError::new("update_network_failed", "更新清单未完整接收。"))? {if chunk.len() > MAX_ENVELOPE.saturating_sub(body.len()) {return Err(UpdateError::new("manifest_too_large", "更新清单超过允许大小。"));}body.extend_from_slice(&chunk);}
        let envelope: Envelope = serde_json::from_slice(&body).map_err(|_| UpdateError::new("invalid_manifest", "签名清单格式无效。"))?;
        if envelope.schema_version != 1 {return Err(UpdateError::new("invalid_manifest", "签名清单版本不受支持。"));}
        let payload = STANDARD.decode(envelope.payload).map_err(|_| UpdateError::new("invalid_manifest", "签名清单内容无效。"))?;
        if payload.len() > MAX_PAYLOAD {return Err(UpdateError::new("manifest_too_large", "更新清单内容超过允许大小。"));}
        let signature = STANDARD.decode(envelope.signature).map_err(|_| UpdateError::new("invalid_signature", "发布清单签名无效，已停止。"))?;
        let signature = Signature::from_slice(&signature).map_err(|_| UpdateError::new("invalid_signature", "发布清单签名无效，已停止。"))?;
        config.key.verify_strict(&payload, &signature).map_err(|_| UpdateError::new("invalid_signature", "发布清单签名验证失败，已停止。"))?;
        let manifest: ReleaseManifest = serde_json::from_slice(&payload).map_err(|_| UpdateError::new("invalid_manifest", "已签名清单的字段无效。"))?;
        let now = now()?;
        if manifest.schema_version != 1 || manifest.app_id != self.running.app_id || manifest.channel != self.running.channel || manifest.notes.len() > 20_000 || manifest.min_data_version > manifest.max_data_version {return Err(UpdateError::new("manifest_mismatch", "清单的应用、渠道或数据版本字段不匹配。"));}
        if manifest.expires_at <= now || manifest.published_at > now.saturating_add(300) || manifest.expires_at <= manifest.published_at || manifest.expires_at - manifest.published_at > MAX_VALIDITY {return Err(UpdateError::new("manifest_expired", "发布清单已过期或发布时间无效，请检查设备时间。"));}
        let version = parse_version(&manifest.version)?;
        let running = parse_version(&self.running.version)?;
        if self.running.channel == "stable" && !version.pre.is_empty() {return Err(UpdateError::new("channel_mismatch", "稳定渠道不接受预发布版本。"));}
        if version.cmp_precedence(&running).is_lt() {return Err(UpdateError::new("rollback_rejected", "发布清单低于当前运行版本，已拒绝降级。"));}
        let artifact = manifest.platforms.get(&self.running.platform).ok_or_else(|| UpdateError::new("platform_unavailable", "此清单未发布当前设备平台的版本。"))?.clone();
        let release = network_url(&artifact.release_page_url, config.source.scheme() == "http")?;
        if release.origin() != config.release_origin.origin() || artifact.file_name.is_empty() || artifact.file_name.len() > 160 || artifact.file_name.contains(['/', '\\', '\0']) || artifact.sha256.len() != 64 || !artifact.sha256.bytes().all(|value| value.is_ascii_hexdigit()) || artifact.size_bytes == 0 || artifact.size_bytes > 2_147_483_648 {return Err(UpdateError::new("invalid_release", "发行页或安装包描述不符合受信来源与完整性规则。"));}
        if let Some(url) = &artifact.download_url {
            let download = network_url(url, config.source.scheme() == "http")?;
            let expected = if self.running.platform.starts_with("windows-") { ["exe", "msi"].as_slice() } else if self.running.platform.starts_with("android-") { ["apk"].as_slice() } else { [].as_slice() };
            if download.origin() != config.release_origin.origin() || !artifact.installer_type.as_deref().is_some_and(|kind| expected.contains(&kind) && artifact.file_name.to_ascii_lowercase().ends_with(&format!(".{kind}"))) {
                return Err(UpdateError::new("invalid_release", "Signed package URL or installer type is invalid."));
            }
        } else if artifact.installer_type.is_some() { return Err(UpdateError::new("invalid_release", "Installer type requires a signed download URL.")); }
        if !version.cmp_precedence(&running).is_gt() {return Ok(self.result("up_to_date", Some(manifest.version), Some(manifest.notes), true));}
        if self.running.data_version < manifest.min_data_version || self.running.data_version > manifest.max_data_version {return Ok(self.result("incompatible", Some(manifest.version), Some(manifest.notes), true));}
        let data_dir = self.app_data_dir.clone();
        let current = self.running.clone();
        let key_id = config.key_id.clone();
        let accepted_version = version.clone();
        tokio::task::spawn_blocking(move || preserve_highest(&data_dir, &current, &key_id, &accepted_version)).await.map_err(|_| UpdateError::storage())??;
        let mut random = [0u8; 24];OsRng.fill_bytes(&mut random);let token = format!("{:x}", Sha256::digest(random));
        *self.candidate.lock().map_err(|_| UpdateError::storage())? = Some(Candidate {artifact: artifact.clone(), version: manifest.version.clone(), token: token.clone(), url: release.to_string(), checked_at: Instant::now(), expires_at: manifest.expires_at});
        let mut result = self.result("available", Some(manifest.version), Some(manifest.notes), true);result.artifact = Some(artifact);result.check_token = Some(token);Ok(result)
    }
    /// The host command opens this URL only after explicit user confirmation.
    /// There is deliberately no renderer-supplied URL and no install method.
    pub fn confirmed_release_url(&self, token: &str, confirmed: bool) -> Result<String, UpdateError> {
        if !confirmed {return Err(UpdateError::new("confirmation_required", "请先明确确认打开可信发行页。"));}
        let candidate = self.candidate.lock().map_err(|_| UpdateError::storage())?;
        let selected = candidate.as_ref().ok_or_else(|| UpdateError::new("check_required", "请先检查并验证发布清单。"))?;
        if token != selected.token || selected.checked_at.elapsed() > LINK_LIFETIME || selected.expires_at <= now()? {return Err(UpdateError::new("check_expired", "更新检查结果已失效，请重新检查。"));}
        Ok(selected.url.clone())
    }
}

#[cfg(test)]
mod tests;

mod download;
pub use download::{DownloadStatus, InstallPrepared, InstallResult};
