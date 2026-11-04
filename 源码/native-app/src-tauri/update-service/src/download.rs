use super::*;
use std::sync::{Arc, atomic::{AtomicBool, Ordering}};
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all="camelCase")]
pub struct DownloadStatus { pub transfer_id: String, pub state: String, pub received: u64, pub total: u64, pub error_code: Option<String> }
#[derive(Debug, Serialize)]
#[serde(rename_all="camelCase")]
pub struct InstallPrepared { pub save_barrier_token: String }
#[derive(Debug, Serialize)]
pub struct InstallResult { pub state: &'static str }
struct Package { file: fs::File, path: tempfile::TempPath }
pub(super) struct Transfer { active: bool, status: DownloadStatus, cancel: Arc<AtomicBool>, candidate: Candidate, file: Option<Package>, barrier: Option<(String, Instant)> }
impl Transfer { pub(super) fn blocks_check(&self)->bool {self.active || self.status.state=="handed_to_system"} }
fn token() -> String { let mut bytes=[0;32]; OsRng.fill_bytes(&mut bytes); format!("{:x}",Sha256::digest(bytes)) }
fn error(code: &'static str) -> UpdateError { UpdateError::new(code,"无法安全完成更新，请重新检查版本后重试。") }
impl UpdateService {
    fn valid_candidate(&self, selected: &Candidate) -> Result<(),UpdateError> {
        if selected.checked_at.elapsed()>LINK_LIFETIME || selected.expires_at<=now()? { return Err(error("check_expired")); }
        let candidate=self.candidate.lock().map_err(|_|UpdateError::storage())?;
        if candidate.as_ref().map(|c| &c.token)!=Some(&selected.token) {return Err(error("check_expired"));}
        let config=self.config.as_ref().ok_or_else(||error("not_configured"))?;
        preserve_highest(&self.app_data_dir,&self.running,&config.key_id,&parse_version(&selected.version)?)
    }
    pub fn download_status(&self,id:&str)->Result<DownloadStatus,UpdateError> {
        let guard=self.transfer.lock().map_err(|_|UpdateError::storage())?;
        let transfer=guard.as_ref().filter(|t|t.status.transfer_id==id).ok_or_else(||error("transfer_unknown"))?;
        Ok(transfer.status.clone())
    }
    pub fn cancel_download(&self,id:&str)->Result<DownloadStatus,UpdateError> {
        let mut guard=self.transfer.lock().map_err(|_|UpdateError::storage())?;
        let t=guard.as_mut().filter(|t|t.status.transfer_id==id).ok_or_else(||error("transfer_unknown"))?;
        if t.status.state=="handed_to_system" {return Err(error("already_handed_to_system"));}
        t.cancel.store(true,Ordering::SeqCst); t.file=None;t.barrier=None;t.status.state="cancelled".into();Ok(t.status.clone())
    }
    pub fn start_download(self:&Arc<Self>,check_token:&str)->Result<DownloadStatus,UpdateError> {
        let selected=self.candidate.lock().map_err(|_|UpdateError::storage())?.as_ref().filter(|c|c.token==check_token).cloned().ok_or_else(||error("check_required"))?;
        self.valid_candidate(&selected)?;
        if selected.artifact.download_url.is_none() {return Err(error("download_unavailable"));}
        let mut guard=self.transfer.lock().map_err(|_|UpdateError::storage())?;
        if guard.as_ref().is_some_and(|t|t.active || matches!(t.status.state.as_str(),"installing"|"handed_to_system")) {return Err(error("update_busy"));}
        let status=DownloadStatus{transfer_id:token(),state:"downloading".into(),received:0,total:selected.artifact.size_bytes,error_code:None};
        let cancel=Arc::new(AtomicBool::new(false));
        *guard=Some(Transfer{active:true,status:status.clone(),cancel:cancel.clone(),candidate:selected.clone(),file:None,barrier:None});
        let service=Arc::clone(self);let id=status.transfer_id.clone();
        tokio::spawn(async move {
            let result=service.receive_package(&id,&selected,&cancel).await;
            if let Ok(mut guard)=service.transfer.lock() { if let Some(t)=guard.as_mut().filter(|t|t.status.transfer_id==id) {
                t.active=false;
                if cancel.load(Ordering::SeqCst) { t.status.state="cancelled".into(); }
                else {match result {Ok(file)=>{t.file=Some(file);t.status.state="ready".into();},Err(e)=>{t.status.state="failed".into();t.status.error_code=Some(e.code.into());}}}
            }}
        });Ok(status)
    }
    async fn receive_package(&self,id:&str,c:&Candidate,cancel:&AtomicBool)->Result<Package,UpdateError> {
        let root=self.app_data_dir.join("packages"); reject_link(&self.app_data_dir)?;fs::create_dir_all(&self.app_data_dir).map_err(|_|UpdateError::storage())?;reject_link(&root)?;fs::create_dir_all(&root).map_err(|_|UpdateError::storage())?;reject_link(&root)?;
        // Only expired native-generated cache entries are eligible. Never follow
        // links or traverse other directories; an active Windows handle rejects deletion.
        for entry in fs::read_dir(&root).map_err(|_|UpdateError::storage())?.flatten() {
            let name=entry.file_name();let name=name.to_string_lossy();
            if !name.starts_with("verified-") || ![".exe",".msi",".apk"].iter().any(|suffix|name.ends_with(suffix)){continue;}
            if let Ok(meta)=fs::symlink_metadata(entry.path()) {
                if meta.is_file() && !meta.file_type().is_symlink() && meta.modified().ok().and_then(|time|time.elapsed().ok()).is_some_and(|age|age>Duration::from_secs(7*86400)) {
                    if reject_link(&entry.path()).is_ok(){let _=fs::remove_file(entry.path());}
                }
            }
        }
        #[cfg(unix)] {use std::os::unix::fs::PermissionsExt;fs::set_permissions(&root,fs::Permissions::from_mode(0o700)).map_err(|_|UpdateError::storage())?;}
        let suffix=format!(".{}",c.artifact.installer_type.as_deref().ok_or_else(||error("invalid_release"))?);
        let mut file=tempfile::Builder::new().prefix("verified-").suffix(&suffix).tempfile_in(root).map_err(|_|UpdateError::storage())?;
        let config=self.config.as_ref().ok_or_else(||error("not_configured"))?;
        let client=Client::builder().redirect(Policy::none()).retry(reqwest::retry::never()).no_proxy().referer(false).connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(1800)).build().map_err(|_|error("update_network_failed"))?;
        let url=network_url(c.artifact.download_url.as_ref().unwrap(),config.source.scheme()=="http")?;
        let request=client.get(url).send();tokio::pin!(request);
        let mut response=loop {if cancel.load(Ordering::SeqCst){return Err(error("cancelled"));}match tokio::time::timeout(Duration::from_millis(100),&mut request).await {Ok(value)=>break value.map_err(|_|error("update_network_failed"))?,Err(_)=>continue}};
        if response.status()!=reqwest::StatusCode::OK || response.headers().contains_key("Content-Encoding") || response.content_length().is_some_and(|n|n!=c.artifact.size_bytes) {return Err(error("package_response_rejected"));}
        let mut size=0u64;let mut digest=Sha256::new();
        loop {
            if cancel.load(Ordering::SeqCst) {return Err(error("cancelled"));}
            // Cancellation is observed even when a server stalls between chunks.
            let chunk=loop {match tokio::time::timeout(Duration::from_millis(100),response.chunk()).await {Ok(value)=>break value.map_err(|_|error("update_network_failed"))?,Err(_)=>if cancel.load(Ordering::SeqCst){return Err(error("cancelled"));}}};
            let Some(chunk)=chunk else {break};size=size.checked_add(chunk.len() as u64).ok_or_else(||error("package_size_mismatch"))?;
            if size>c.artifact.size_bytes {return Err(error("package_size_mismatch"));}
            file.write_all(&chunk).map_err(|_|UpdateError::storage())?;digest.update(&chunk);
            if let Ok(mut guard)=self.transfer.lock(){if let Some(t)=guard.as_mut().filter(|t|t.status.transfer_id==id){t.status.received=size;}}
        }
        if size!=c.artifact.size_bytes || format!("{:x}",digest.finalize())!=c.artifact.sha256.to_ascii_lowercase(){return Err(error("package_integrity_failed"));}
        file.as_file().sync_all().map_err(|_|UpdateError::storage())?;self.valid_candidate(c)?;
        let path=file.into_temp_path();
        let mut options=fs::OpenOptions::new();options.read(true);
        #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;options.share_mode(1);}
        let file=options.open(&path).map_err(|_|UpdateError::storage())?;
        Ok(Package{file,path})
    }
    pub fn prepare_install(&self,id:&str)->Result<InstallPrepared,UpdateError>{
        let mut guard=self.transfer.lock().map_err(|_|UpdateError::storage())?;
        let t=guard.as_mut().filter(|t|t.status.transfer_id==id && t.status.state=="ready").ok_or_else(||error("package_not_ready"))?;
        self.valid_candidate(&t.candidate)?;let value=token();t.barrier=Some((value.clone(),Instant::now()));Ok(InstallPrepared{save_barrier_token:value})
    }
    pub fn cancel_prepare(&self,id:&str,barrier:&str)->Result<(),UpdateError>{
        let mut guard=self.transfer.lock().map_err(|_|UpdateError::storage())?;
        let t=guard.as_mut().filter(|t|t.status.transfer_id==id).ok_or_else(||error("transfer_unknown"))?;
        if t.barrier.as_ref().is_some_and(|(value,_)| value==barrier) {t.barrier=None;} Ok(())
    }
    pub fn install_with<F>(&self,id:&str,confirmed:bool,saved:bool,barrier:&str,launch:F)->Result<InstallResult,UpdateError> where F:FnOnce(&Path,&ReleaseArtifact,&str)->Result<(),UpdateError>{
        if !confirmed || !saved {return Err(error("confirmation_required"));}
        let mut guard=self.transfer.lock().map_err(|_|UpdateError::storage())?;
        let t=guard.as_mut().filter(|t|t.status.transfer_id==id && t.status.state=="ready").ok_or_else(||error("package_not_ready"))?;
        let challenge=t.barrier.take().ok_or_else(||error("save_barrier_required"))?;
        if challenge.0!=barrier || challenge.1.elapsed()>Duration::from_secs(60) {return Err(error("save_barrier_expired"));}
        self.valid_candidate(&t.candidate)?;
        let file=t.file.as_mut().ok_or_else(||error("package_not_ready"))?;
        reject_link(file.path.as_ref())?;
        // Rehash from the retained original handle and separately from the pathname
        // immediately before handoff; no renderer controls either pathname or args.
        use std::io::{Seek,SeekFrom};file.file.seek(SeekFrom::Start(0)).map_err(|_|UpdateError::storage())?;
        fn verify(mut reader:impl Read,a:&ReleaseArtifact)->Result<(),UpdateError>{let mut digest=Sha256::new();let mut size=0u64;let mut buf=[0;65536];loop{let n=reader.read(&mut buf).map_err(|_|UpdateError::storage())?;if n==0{break}size+=n as u64;if size>a.size_bytes{return Err(error("package_integrity_failed"));}digest.update(&buf[..n]);}if size!=a.size_bytes||format!("{:x}",digest.finalize())!=a.sha256.to_ascii_lowercase(){return Err(error("package_integrity_failed"));}Ok(())}
        verify(&mut file.file,&t.candidate.artifact)?;verify(fs::File::open(&file.path).map_err(|_|UpdateError::storage())?,&t.candidate.artifact)?;
        launch(file.path.as_ref(),&t.candidate.artifact,&t.candidate.version)?;
        // The system may open the verified package after launcher acknowledgement.
        // Keep it across application exit rather than deleting its pathname early.
        if let Some(package)=t.file.take(){let Package{file,path}=package;drop(file);let _=path.keep();}
        t.status.state="handed_to_system".into();Ok(InstallResult{state:"handed_to_system"})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{Fixture,key,service,ready_download};
    #[tokio::test]
    async fn changed_cached_bytes_are_rejected_by_preinstall_hash_even_when_size_matches() {
        let fixture=Fixture::start().await;let signer=key();let dir=tempfile::tempdir().unwrap();let service=Arc::new(service(&fixture,&signer,&dir));
        let status=ready_download(&fixture,&signer,&service,b"good").await;let gate=service.prepare_install(&status.transfer_id).unwrap();
        // Simulate substituted on-disk bytes while retaining the signed artifact
        // expectations. The normal Windows handle prevents such writes/deletes.
        let mut replacement=tempfile::NamedTempFile::new_in(dir.path()).unwrap();replacement.write_all(b"evil").unwrap();let path=replacement.into_temp_path();let file=fs::File::open(&path).unwrap();
        service.transfer.lock().unwrap().as_mut().unwrap().file=Some(Package{file,path});
        assert_eq!(service.install_with(&status.transfer_id,true,true,&gate.save_barrier_token,|_,_,_|panic!("must never launch substituted bytes")).unwrap_err().code,"package_integrity_failed");
    }
}
