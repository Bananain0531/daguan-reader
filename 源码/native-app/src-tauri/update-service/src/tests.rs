use super::*;
use ed25519_dalek::{Signer, SigningKey};
use std::sync::{Arc, atomic::{AtomicUsize, Ordering}};
use tempfile::TempDir;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};

#[derive(Clone)]
struct Reply {status: u16, body: Vec<u8>, content_type: &'static str, location: Option<String>, omit_length: bool}
pub(super) struct Fixture {
    origin: String,
    reply: Arc<Mutex<Reply>>,
    requests: Arc<AtomicUsize>,
    headers: Arc<Mutex<Vec<String>>>,
    task: tokio::task::JoinHandle<()>,
}
impl Fixture {
    pub(super) async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let reply = Arc::new(Mutex::new(Reply {status: 200, body: b"{}".to_vec(), content_type: "application/json", location: None, omit_length: false}));
        let requests = Arc::new(AtomicUsize::new(0));let headers = Arc::new(Mutex::new(Vec::new()));
        let (responses, count, heads) = (reply.clone(), requests.clone(), headers.clone());
        let task = tokio::spawn(async move {loop {
            let Ok((mut stream, _)) = listener.accept().await else {break;};
            let (responses, count, heads) = (responses.clone(), count.clone(), heads.clone());
            tokio::spawn(async move {
                let mut head = Vec::new();let mut byte = [0u8; 1];
                while head.len() < 16_384 && !head.ends_with(b"\r\n\r\n") {if stream.read_exact(&mut byte).await.is_err() {return;}head.push(byte[0]);}
                count.fetch_add(1, Ordering::SeqCst);heads.lock().unwrap().push(String::from_utf8_lossy(&head).to_string());
                let response = responses.lock().unwrap().clone();
                if response.status==0 {tokio::time::sleep(Duration::from_secs(2)).await;return;}
                let mut header = format!("HTTP/1.1 {} Fixture\r\nContent-Type: {}\r\nConnection: close\r\n", response.status, response.content_type);
                if !response.omit_length {header.push_str(&format!("Content-Length: {}\r\n", response.body.len()));}
                if let Some(location) = response.location {header.push_str(&format!("Location: {}\r\n", location));}
                header.push_str("\r\n");
                let _ = stream.write_all(header.as_bytes()).await;let _ = stream.write_all(&response.body).await;let _ = stream.shutdown().await;
            });
        }});
        Self {origin, reply, requests, headers, task}
    }
    fn body(&self, body: Vec<u8>) {*self.reply.lock().unwrap() = Reply {status: 200, body, content_type: "application/json", location: None, omit_length: false};}
}
impl Drop for Fixture {fn drop(&mut self) {self.task.abort();}}
pub(super) fn key() -> SigningKey {let mut bytes = [0u8; 32];OsRng.fill_bytes(&mut bytes);SigningKey::from_bytes(&bytes)}
fn running() -> RunningRelease {RunningRelease {version: "0.1.0".into(), app_id: "com.transight.reader.app".into(), platform: "windows-x86_64".into(), channel: "stable".into(), data_version: 1}}
fn manifest(origin: &str) -> ReleaseManifest {
    let mut platforms = BTreeMap::new();
    platforms.insert("windows-x86_64".into(), ReleaseArtifact {download_url: None, installer_type: None, release_page_url: format!("{origin}/releases/0.2.0"), file_name: "Transight-0.2.0.exe".into(), sha256: "a".repeat(64), size_bytes: 1_234_567});
    platforms.insert("android-aarch64".into(), ReleaseArtifact {download_url: None, installer_type: None, release_page_url: format!("{origin}/releases/android/0.2.0"), file_name: "Transight-0.2.0.apk".into(), sha256: "b".repeat(64), size_bytes: 2_345_678});
    ReleaseManifest {schema_version: 1, app_id: running().app_id, version: "0.2.0".into(), channel: "stable".into(), notes: "Synthetic release only; no installation.".into(), min_data_version: 1, max_data_version: 1, published_at: now().unwrap() - 60, expires_at: now().unwrap() + 3600, platforms}
}
fn signed(manifest: &ReleaseManifest, key: &SigningKey) -> Vec<u8> {
    let payload = serde_json::to_vec(manifest).unwrap();let signature = key.sign(&payload);
    serde_json::to_vec(&Envelope {schema_version: 1, payload: STANDARD.encode(payload), signature: STANDARD.encode(signature.to_bytes())}).unwrap()
}
pub(super) fn service(fixture: &Fixture, key: &SigningKey, directory: &TempDir) -> UpdateService {
    UpdateService::new(running(), Some(&format!("{}/manifest.json", fixture.origin)), Some(&STANDARD.encode(key.verifying_key().to_bytes())), Some(&fixture.origin), directory.path().to_owned(), true).unwrap()
}

#[tokio::test]
async fn unconfigured_is_honest_and_never_fetches_or_creates_state() {
    let directory = tempfile::tempdir().unwrap();let path = directory.path().join("not-created");
    let service = UpdateService::new(running(), None, None, None, path.clone(), false).unwrap();
    assert!(!service.status().configured);assert!(!service.status().installation_supported);
    assert_eq!(service.check().await.unwrap().state, "not_configured");assert!(!path.exists());
    assert_eq!(service.confirmed_release_url("anything", true).unwrap_err().code, "check_required");
}
#[test]
fn partial_config_untrusted_schemes_credentials_and_bad_keys_fail_closed() {
    let directory = tempfile::tempdir().unwrap();let public = STANDARD.encode(key().verifying_key().to_bytes());
    assert!(UpdateService::new(running(), Some("https://updates.example.invalid/manifest"), None, None, directory.path().into(), false).is_err());
    for source in ["http://updates.example.invalid/manifest", "https://name:password@updates.example.invalid/manifest", "file:///tmp/update", "https://updates.example.invalid/manifest?token=synthetic", "https://updates.example.invalid/manifest#fragment"] {
        assert!(UpdateService::new(running(), Some(source), Some(&public), Some("https://updates.example.invalid"), directory.path().into(), false).is_err());
    }
    assert!(UpdateService::new(running(), Some("https://updates.example.invalid/manifest"), Some("invalid"), Some("https://updates.example.invalid"), directory.path().into(), false).is_err());
    for version in ["1.01.0", "1.0.0-beta..1", "90071992547409930.0.0.0", "invalid"] {assert!(parse_version(version).is_err());}
}
#[tokio::test]
async fn valid_signed_release_is_platform_bound_and_open_needs_current_confirmation_token() {
    let fixture = Fixture::start().await;let signer = key();let directory = tempfile::tempdir().unwrap();let service = service(&fixture, &signer, &directory);
    fixture.body(signed(&manifest(&fixture.origin), &signer));
    let checked = service.check().await.unwrap();assert_eq!(checked.state, "available");assert!(checked.signature_verified);assert!(!checked.package_verified);assert_eq!(checked.status.installation_supported,cfg!(any(windows,target_os="android")));
    assert_eq!(checked.artifact.as_ref().unwrap().file_name, "Transight-0.2.0.exe");
    let token = checked.check_token.unwrap();
    assert_eq!(service.confirmed_release_url(&token, false).unwrap_err().code, "confirmation_required");
    assert_eq!(service.confirmed_release_url("not-a-token", true).unwrap_err().code, "check_expired");
    assert_eq!(service.confirmed_release_url(&token, true).unwrap(), format!("{}/releases/0.2.0", fixture.origin));
    assert!(fixture.headers.lock().unwrap().iter().all(|head| !head.to_ascii_lowercase().contains("cookie:") && !head.to_ascii_lowercase().contains("authorization:")));
    service.candidate.lock().unwrap().as_mut().unwrap().checked_at = Instant::now() - LINK_LIFETIME - Duration::from_secs(1);
    assert_eq!(service.confirmed_release_url(&token, true).unwrap_err().code, "check_expired");
    let mut android = running();android.platform = "android-aarch64".into();
    let android_service = UpdateService::new(android, Some(&format!("{}/manifest.json", fixture.origin)), Some(&STANDARD.encode(signer.verifying_key().to_bytes())), Some(&fixture.origin), directory.path().join("android"), true).unwrap();
    assert_eq!(android_service.check().await.unwrap().artifact.unwrap().file_name, "Transight-0.2.0.apk");
}
#[tokio::test]
async fn altered_payload_and_wrong_signing_key_never_expose_an_openable_link() {
    let fixture = Fixture::start().await;let signer = key();let directory = tempfile::tempdir().unwrap();let service = service(&fixture, &signer, &directory);
    let valid = signed(&manifest(&fixture.origin), &signer);let mut altered: Envelope = serde_json::from_slice(&valid).unwrap();
    let mut payload: ReleaseManifest = serde_json::from_slice(&STANDARD.decode(&altered.payload).unwrap()).unwrap();payload.notes.push_str(" tampered");altered.payload = STANDARD.encode(serde_json::to_vec(&payload).unwrap());
    fixture.body(serde_json::to_vec(&altered).unwrap());assert_eq!(service.check().await.unwrap_err().code, "invalid_signature");
    fixture.body(signed(&manifest(&fixture.origin), &key()));assert_eq!(service.check().await.unwrap_err().code, "invalid_signature");
    assert_eq!(service.confirmed_release_url("anything", true).unwrap_err().code, "check_required");
}
#[tokio::test]
async fn redirect_and_oversized_streams_are_rejected_without_following_or_installing() {
    let fixture = Fixture::start().await;let signer = key();let directory = tempfile::tempdir().unwrap();let service = service(&fixture, &signer, &directory);
    *fixture.reply.lock().unwrap() = Reply {status: 302, body: Vec::new(), content_type: "application/json", location: Some(format!("{}/another", fixture.origin)), omit_length: false};
    assert_eq!(service.check().await.unwrap_err().code, "update_redirect_rejected");assert_eq!(fixture.requests.load(Ordering::SeqCst), 1);
    *fixture.reply.lock().unwrap() = Reply {status: 200, body: vec![b'x'; MAX_ENVELOPE + 1], content_type: "application/json", location: None, omit_length: true};
    assert_eq!(service.check().await.unwrap_err().code, "manifest_too_large");
    assert_eq!(service.confirmed_release_url("anything", true).unwrap_err().code, "check_required");
}
#[tokio::test]
async fn application_channel_data_platform_clock_and_link_origins_are_checked() {
    let fixture = Fixture::start().await;let signer = key();let directory = tempfile::tempdir().unwrap();let service = service(&fixture, &signer, &directory);
    let mut value = manifest(&fixture.origin);value.app_id = "different.app".into();fixture.body(signed(&value, &signer));assert_eq!(service.check().await.unwrap_err().code, "manifest_mismatch");
    value = manifest(&fixture.origin);value.channel = "beta".into();fixture.body(signed(&value, &signer));assert_eq!(service.check().await.unwrap_err().code, "manifest_mismatch");
    value = manifest(&fixture.origin);value.platforms.remove("windows-x86_64");fixture.body(signed(&value, &signer));assert_eq!(service.check().await.unwrap_err().code, "platform_unavailable");
    value = manifest(&fixture.origin);value.expires_at = now().unwrap() - 1;fixture.body(signed(&value, &signer));assert_eq!(service.check().await.unwrap_err().code, "manifest_expired");
    value = manifest(&fixture.origin);value.min_data_version = 2;value.max_data_version = 2;fixture.body(signed(&value, &signer));let result = service.check().await.unwrap();assert_eq!(result.state, "incompatible");assert!(result.check_token.is_none());
    value = manifest(&fixture.origin);value.platforms.get_mut("windows-x86_64").unwrap().release_page_url = "https://untrusted.example.invalid/release".into();fixture.body(signed(&value, &signer));assert_eq!(service.check().await.unwrap_err().code, "invalid_release");
    value = manifest(&fixture.origin);value.platforms.get_mut("windows-x86_64").unwrap().sha256 = "wrong".into();fixture.body(signed(&value, &signer));assert_eq!(service.check().await.unwrap_err().code, "invalid_release");
}
#[tokio::test]
async fn installed_and_previously_verified_versions_prevent_downgrade_and_replay() {
    let fixture = Fixture::start().await;let signer = key();let directory = tempfile::tempdir().unwrap();let first = service(&fixture, &signer, &directory);
    let mut value = manifest(&fixture.origin);value.version = "0.0.9".into();fixture.body(signed(&value, &signer));assert_eq!(first.check().await.unwrap_err().code, "rollback_rejected");
    value.version = "0.1.0+same-build-metadata".into();fixture.body(signed(&value, &signer));assert_eq!(first.check().await.unwrap().state, "up_to_date");
    value.version = "0.3.0".into();fixture.body(signed(&value, &signer));let token = first.check().await.unwrap().check_token.unwrap();
    value.version = "0.2.0".into();fixture.body(signed(&value, &signer));assert_eq!(first.check().await.unwrap_err().code, "rollback_rejected");
    assert_eq!(first.confirmed_release_url(&token, true).unwrap_err().code, "check_required");
    let restarted = service(&fixture, &signer, &directory);assert_eq!(restarted.check().await.unwrap_err().code, "rollback_rejected");
}
#[tokio::test]
async fn corrupt_trust_state_does_not_reset_itself_or_reenable_release_opening() {
    let fixture = Fixture::start().await;let signer = key();let directory = tempfile::tempdir().unwrap();let service = service(&fixture, &signer, &directory);
    fixture.body(signed(&manifest(&fixture.origin), &signer));service.check().await.unwrap();
    let state = directory.path().join("native-update-trust/highest-version-v1.json");fs::write(&state, b"corrupt synthetic state").unwrap();
    assert_eq!(service.check().await.unwrap_err().code, "update_trust_unavailable");assert_eq!(fs::read(&state).unwrap(), b"corrupt synthetic state");
}

pub(super) async fn ready_download(fixture: &Fixture, signer: &SigningKey, service: &Arc<UpdateService>, bytes: &[u8]) -> DownloadStatus {
    let mut release=manifest(&fixture.origin);
    let artifact=release.platforms.get_mut("windows-x86_64").unwrap();
    artifact.download_url=Some(format!("{}/package.exe",fixture.origin));artifact.installer_type=Some("exe".into());
    artifact.sha256=format!("{:x}",Sha256::digest(bytes));artifact.size_bytes=bytes.len() as u64;
    fixture.body(signed(&release,signer));let checked=service.check().await.unwrap();
    fixture.body(bytes.to_vec());let started=service.start_download(&checked.check_token.unwrap()).unwrap();
    for _ in 0..100 {let status=service.download_status(&started.transfer_id).unwrap();if status.state!="downloading"{return status;}tokio::time::sleep(Duration::from_millis(10)).await;}
    panic!("download did not finish")
}
#[tokio::test]
async fn signed_download_exact_hash_and_one_use_save_gate_mock_install() {
    let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
    let status=ready_download(&fixture,&signer,&service,b"synthetic non executable fixture").await;
    assert_eq!(status.state,"ready");assert_eq!(status.received,status.total);
    let id=&status.transfer_id;let gate=service.prepare_install(id).unwrap();
    assert_eq!(service.install_with(id,false,true,&gate.save_barrier_token,|_,_,_|panic!("must not launch")).unwrap_err().code,"confirmation_required");
    let launches=AtomicUsize::new(0);
    let result=service.install_with(id,true,true,&gate.save_barrier_token,|path,artifact,_version| {assert_eq!(artifact.installer_type.as_deref(),Some("exe"));assert_eq!(fs::read(path).unwrap(),b"synthetic non executable fixture");launches.fetch_add(1,Ordering::SeqCst);Ok(())}).unwrap();
    assert_eq!(result.state,"handed_to_system");assert_eq!(launches.load(Ordering::SeqCst),1);
    assert!(service.install_with(id,true,true,&gate.save_barrier_token,|_,_,_|panic!("no replay")).is_err());
}
#[tokio::test]
async fn cancellation_destroys_ready_package_and_cannot_install() {
    let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
    let status=ready_download(&fixture,&signer,&service,b"cancel fixture").await;let gate=service.prepare_install(&status.transfer_id).unwrap();
    assert_eq!(service.cancel_download(&status.transfer_id).unwrap().state,"cancelled");
    assert!(service.install_with(&status.transfer_id,true,true,&gate.save_barrier_token,|_,_,_|panic!("cancelled installer")).is_err());
    assert_eq!(fs::read_dir(dir.path().join("packages")).unwrap().count(),0);
}
#[tokio::test]
async fn changed_check_invalidates_ready_package_and_save_challenge() {
    let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
    let status=ready_download(&fixture,&signer,&service,b"stale fixture").await;let gate=service.prepare_install(&status.transfer_id).unwrap();
    fixture.body(signed(&manifest(&fixture.origin),&signer));service.check().await.unwrap();
    assert_eq!(service.install_with(&status.transfer_id,true,true,&gate.save_barrier_token,|_,_,_|panic!("stale installer")).unwrap_err().code,"check_expired");
}
#[tokio::test]
async fn signed_download_rejects_wrong_actual_hash_and_cleans_partial() {
    let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
    let mut release=manifest(&fixture.origin);let a=release.platforms.get_mut("windows-x86_64").unwrap();a.download_url=Some(format!("{}/package.exe",fixture.origin));a.installer_type=Some("exe".into());a.size_bytes=3;a.sha256="0".repeat(64);
    fixture.body(signed(&release,&signer));let check=service.check().await.unwrap();fixture.body(b"bad".to_vec());let start=service.start_download(&check.check_token.unwrap()).unwrap();
    for _ in 0..100 {let status=service.download_status(&start.transfer_id).unwrap();if status.state=="failed" {assert_eq!(status.error_code.as_deref(),Some("package_integrity_failed"));assert_eq!(fs::read_dir(dir.path().join("packages")).unwrap().count(),0);return}tokio::time::sleep(Duration::from_millis(10)).await;}panic!("missing failure")
}

#[tokio::test]
async fn stalled_headers_cancel_promptly_and_single_active_download() {
    let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
    let mut release=manifest(&fixture.origin);let a=release.platforms.get_mut("windows-x86_64").unwrap();a.download_url=Some(format!("{}/package.exe",fixture.origin));a.installer_type=Some("exe".into());
    fixture.body(signed(&release,&signer));let checked=service.check().await.unwrap();let token=checked.check_token.unwrap();
    fixture.reply.lock().unwrap().status=0;
    let started=service.start_download(&token).unwrap();assert_eq!(service.start_download(&token).unwrap_err().code,"update_busy");
    assert_eq!(service.check().await.unwrap_err().code,"update_busy");
    for _ in 0..100 {if fixture.requests.load(Ordering::SeqCst)>=2{break;}tokio::time::sleep(Duration::from_millis(5)).await;}
    let cancelled_at=Instant::now();
    service.cancel_download(&started.transfer_id).unwrap();assert_eq!(service.start_download(&token).unwrap_err().code,"update_busy");
    tokio::time::timeout(Duration::from_secs(1),async {loop {if service.start_download(&token).is_ok(){break;}tokio::time::sleep(Duration::from_millis(10)).await;}}).await.unwrap();assert!(cancelled_at.elapsed()<Duration::from_millis(500));
}
#[tokio::test]
async fn signed_download_redirect_and_length_fail_without_opening_installer() {
    for redirect in [false,true] {
        let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
        let mut release=manifest(&fixture.origin);let a=release.platforms.get_mut("windows-x86_64").unwrap();a.download_url=Some(format!("{}/package.exe",fixture.origin));a.installer_type=Some("exe".into());a.size_bytes=1;
        fixture.body(signed(&release,&signer));let checked=service.check().await.unwrap();
        if redirect {let mut reply=fixture.reply.lock().unwrap();reply.status=302;reply.location=Some("https://untrusted.invalid/payload.exe".into());}else{fixture.body(b"oversized".to_vec());}
        let started=service.start_download(&checked.check_token.unwrap()).unwrap();
        for _ in 0..100 {let status=service.download_status(&started.transfer_id).unwrap();if status.state=="failed" {assert_eq!(status.error_code.as_deref(),Some("package_response_rejected"));assert_eq!(fixture.requests.load(Ordering::SeqCst),2);break;}tokio::time::sleep(Duration::from_millis(10)).await;}
        assert!(service.prepare_install(&started.transfer_id).is_err());
    }
}
#[tokio::test]
async fn windows_retained_package_handle_denies_write_and_delete_until_handoff() {
    let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
    let status=ready_download(&fixture,&signer,&service,b"locked fixture").await;
    let path=fs::read_dir(dir.path().join("packages")).unwrap().next().unwrap().unwrap().path();
    #[cfg(windows)] {assert!(fs::OpenOptions::new().write(true).open(&path).is_err());assert!(fs::remove_file(&path).is_err());}
    let gate=service.prepare_install(&status.transfer_id).unwrap();service.cancel_prepare(&status.transfer_id,&gate.save_barrier_token).unwrap();
    assert_eq!(service.install_with(&status.transfer_id,true,true,&gate.save_barrier_token,|_,_,_|panic!("cancelled gate")).unwrap_err().code,"save_barrier_required");
}

#[test]
fn node_offline_signer_envelope_interoperates_with_rust_strict_verifier() {
    let vector:serde_json::Value=serde_json::from_str(include_str!("../fixtures/node-signed-release.json")).unwrap();
    let key:[u8;32]=STANDARD.decode(vector["publicKey"].as_str().unwrap()).unwrap().try_into().unwrap();
    let verifier=VerifyingKey::from_bytes(&key).unwrap();assert!(!verifier.is_weak());
    let envelope:Envelope=serde_json::from_value(vector["envelope"].clone()).unwrap();assert_eq!(envelope.schema_version,1);
    let payload=STANDARD.decode(envelope.payload).unwrap();let signature=Signature::from_slice(&STANDARD.decode(envelope.signature).unwrap()).unwrap();
    verifier.verify_strict(&payload,&signature).unwrap();
    let manifest:ReleaseManifest=serde_json::from_slice(&payload).unwrap();assert_eq!(manifest.app_id,"com.transight.reader.app");assert_eq!(manifest.version,"0.2.0");assert_eq!(manifest.published_at,1900000000);
    let mut tampered=payload;tampered[0]^=1;assert!(verifier.verify_strict(&tampered,&signature).is_err());
}

#[tokio::test]
async fn check_waiting_during_mock_handoff_cannot_replace_install_candidate() {
    let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
    let status=ready_download(&fixture,&signer,&service,b"race fixture").await;let gate=service.prepare_install(&status.transfer_id).unwrap();
    let (entered,started)=std::sync::mpsc::channel();let installer=service.clone();
    let task=tokio::task::spawn_blocking(move ||installer.install_with(&status.transfer_id,true,true,&gate.save_barrier_token,|_,_,_|{entered.send(()).unwrap();std::thread::sleep(Duration::from_millis(100));Ok(())}));
    started.recv_timeout(Duration::from_secs(1)).unwrap();
    assert_eq!(service.check().await.unwrap_err().code,"update_busy");assert_eq!(task.await.unwrap().unwrap().state,"handed_to_system");
}

#[tokio::test]
async fn installer_or_uac_rejection_preserves_ready_package_and_requires_fresh_save() {
    let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
    let status=ready_download(&fixture,&signer,&service,b"mock UAC cancellation").await;let gate=service.prepare_install(&status.transfer_id).unwrap();
    let rejected=service.install_with(&status.transfer_id,true,true,&gate.save_barrier_token,|_,_,_|Err(UpdateError::new("installer_cancelled","Synthetic cancellation"))).unwrap_err();
    assert_eq!(rejected.code,"installer_cancelled");assert_eq!(service.download_status(&status.transfer_id).unwrap().state,"ready");
    assert_eq!(service.install_with(&status.transfer_id,true,true,&gate.save_barrier_token,|_,_,_|panic!("consumed gate")).unwrap_err().code,"save_barrier_required");
    assert_ne!(service.prepare_install(&status.transfer_id).unwrap().save_barrier_token,gate.save_barrier_token);
}
