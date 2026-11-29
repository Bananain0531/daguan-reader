//! Native directory capabilities for the existing .transight library format.
//! IPC accepts opaque tokens and protocol names, never renderer filesystem paths.
use super::*;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

mod record_query;
pub use record_query::{IndexedRecord, RecordHead};

const MAX_CAPS: usize = 65_536;
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Role { Selection, Library, Meta, Records, Files, Bucket, File }
#[derive(Clone, Debug)]
struct Cap {path: PathBuf, root: PathBuf, root_identity: String, role: Role}
#[derive(Default)]
struct CapStore {
    by_id: HashMap<String, Cap>,
    by_target: HashMap<(PathBuf, Role, String), String>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {pub id: String, pub name: String, pub kind: &'static str, pub record_query: bool}
#[derive(Clone, Serialize, Deserialize)]
struct Grant {path: PathBuf, identity: String}
#[derive(Default, Serialize, Deserialize)]
struct Grants {libraries: HashMap<String, Grant>}
pub struct FolderService {
    cache: PathBuf,
    caps: Mutex<CapStore>,
    record_catalog: Mutex<record_query::RecordCatalog>,
    staged: Mutex<HashMap<PathBuf, String>>,
    locks: Mutex<HashMap<PathBuf, File>>,
    writes: Mutex<HashMap<String, FolderWriter>>,
    rollback_files: Mutex<HashSet<PathBuf>>,
    config: Mutex<()>,
    pub(crate) operations: Mutex<()>,
    _profile_lock: File,
}
struct FolderWriter {scratch: Scratch, target: PathBuf, root: PathBuf, root_identity: String, bytes: u64, digest: Sha256, _pins: Vec<File>}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadFile {pub id: String, pub name: String, pub bytes: u64, pub sha256: String}
fn invalid() -> FileError {error("invalid_entry", "资料库文件名称或范围无效。")}
fn missing() -> FileError {error("not_found", "资料库文件不存在，请重新连接原资料库。")}
fn uuid(value: &str) -> bool {Uuid::parse_str(value).is_ok_and(|id| id.to_string() == value)}
fn library_id(value: &str) -> bool {value.strip_prefix("folder-").is_some_and(uuid)}
fn safe_name(value: &str) -> bool {
    !value.is_empty() && value.len() <= 180 && value != "." && value != ".."
        && !value.chars().any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '"' | '<' | '>' | '|' | '?' | '*'))
        && !value.ends_with(['.', ' '])
}
fn record_name(value: &str) -> bool {
    value == "key.json" || value.strip_suffix(".json").and_then(|s| s.strip_prefix("r-").or_else(|| s.strip_prefix("v-")).or_else(|| s.strip_prefix("p-"))).is_some_and(uuid)
}
fn payload_name(value: &str) -> bool {
    value.rsplit_once('.').is_some_and(|(id, ext)| uuid(id) && !ext.is_empty() && ext.len() <= 10 && ext.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
}
fn open_directory(path: &Path) -> Result<File> {
    reject_links(path)?;
    let file = open_directory_handle(path)?;
    reject_links(path)?;
    Ok(file)
}
fn open_directory_handle(path: &Path) -> Result<File> {
    let mut opts = OpenOptions::new();opts.read(true);
    #[cfg(windows)] {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_TRAVERSE, FILE_SHARE_READ, FILE_SHARE_WRITE};
        // Ancestors need identity/attribute checks and traversal, not directory
        // enumeration. GENERIC_READ would reject an otherwise writable library
        // below a parent whose listing is denied. Keep TRAVERSE: attributes-only
        // handles do not participate in delete-sharing checks on Windows.
        opts.access_mode(FILE_READ_ATTRIBUTES | FILE_TRAVERSE);
        // No SHARE_DELETE: pin each ancestor against rename/reparse substitution.
        opts.custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT).share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE);
    }
    #[cfg(target_os = "android")] {
        use std::os::unix::fs::OpenOptionsExt;
        // Android permits traversing /data without listing it. O_PATH obtains
        // metadata handles without requiring read access to system ancestors.
        opts.custom_flags(libc::O_PATH | libc::O_DIRECTORY | libc::O_NOFOLLOW);
    }
    let file = opts.open(path).map_err(|e|fs_error("directory_open",e))?;
    let metadata=file.metadata().map_err(|e|fs_error("directory_metadata",e))?;
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if metadata.file_attributes() & 0x400 != 0{return Err(error("linked_path","资料库目录不能使用重定向。"));}}
    if !metadata.is_dir() {return Err(invalid());}
    Ok(file)
}
fn pin_chain(path: &Path) -> Result<Vec<File>> {
    if !path.is_absolute() { return Err(error("invalid_path", "请选择本机绝对路径。")); }
    let mut ancestors: Vec<_> = path.ancestors().filter(|p| p.exists()).collect();
    ancestors.reverse();
    // Opening each ancestor top-down with OPEN_REPARSE_POINT/O_NOFOLLOW and
    // no-delete sharing rejects links at every level while preventing rename
    // substitution before descending into the next child.
    let mut pins = Vec::with_capacity(ancestors.len());
    for ancestor in ancestors {
        #[cfg(not(any(windows, target_os = "android")))]
        {
            let meta = fs::symlink_metadata(ancestor).map_err(|e| fs_error("path_metadata", e))?;
            if meta.file_type().is_symlink() {
                return Err(error("linked_path", "请选择不经过链接或重定向文件夹的保存位置。"));
            }
        }
        pins.push(open_directory_handle(ancestor)?);
    }
    Ok(pins)
}
fn identity(path: &Path) -> Result<String> {
    let file = open_directory(path)?;
    #[cfg(windows)] {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION};
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe {std::mem::zeroed()};
        if unsafe {GetFileInformationByHandle(file.as_raw_handle() as _, &mut info)} == 0 {return Err(fs_error("directory_identity",std::io::Error::last_os_error()));}
        Ok(format!("{}:{}:{}", info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow))
    }
    #[cfg(unix)] {use std::os::unix::fs::MetadataExt;let m=file.metadata().map_err(io_error)?;Ok(format!("{}:{}",m.dev(),m.ino()))}
    #[cfg(not(any(windows, unix)))] {let _=file;Err(error("unsupported", "此平台尚未支持普通文件夹资料库。"))}
}
fn read_regular(path: &Path) -> Result<File> {read_regular_at(path,"file_open")}
fn read_regular_at(path: &Path, operation: &'static str) -> Result<File> {
    reject_links(path)?;
    let mut opts = OpenOptions::new();opts.read(true);
    #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;opts.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);}
    let file = opts.open(path).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound {fs_context(missing(),operation,e)} else {fs_error(operation,e)})?;
    let metadata=file.metadata().map_err(|e|fs_error("file_metadata",e))?;
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if metadata.file_attributes() & 0x400 != 0{return Err(error("linked_path","资料库文件不能使用重定向。"));}}
    if !metadata.is_file() {return Err(invalid());}
    reject_links(path)?;Ok(file)
}
fn marker(path: &Path) -> Result<String> {
    let mut file=read_regular_at(&path.join("transight-library.json"),"marker_open")?;
    if file.metadata().map_err(|e|fs_error("marker_metadata",e))?.len() > 8192 {return Err(invalid());}
    let mut bytes=Vec::new();file.read_to_end(&mut bytes).map_err(|e|fs_error("marker_read",e))?;
    let v: serde_json::Value=serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    let id=v.get("id").and_then(|s|s.as_str()).filter(|s|library_id(s)).ok_or_else(invalid)?;
    if v.get("format").and_then(|s|s.as_str())!=Some("transight-open-library") || v.get("version").and_then(|n|n.as_u64())!=Some(1) {return Err(invalid());}
    Ok(id.to_owned())
}
impl FileService {
    pub fn with_library_folder(
        &self, library_id: &str, open: impl FnOnce(&Path) -> Result<()>,
    ) -> Result<()> {
        let _operation = self.folders.operations.lock().map_err(state_error)?;
        let entry = self.folders.restore(library_id)?
            .ok_or_else(|| error("unknown_library", "请先连接资料文件夹。"))?;
        let (cap, _pins) = self.folders.checked(&entry.id)?;
        open(&cap.path)
    }
}

impl FolderService {
    pub fn new(cache: PathBuf) -> Result<Self> {
        let _pins=pin_chain(&cache)?;let path=cache.join("native-profile.lock");reject_links(&path)?;
        let mut options=OpenOptions::new();options.read(true).write(true).create(true);
        #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;options.share_mode(0).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);}
        let profile_lock=options.open(&path).map_err(|e|fs_context(error("profile_busy","大观阅读器已在使用此本机资料配置。请关闭另一个阅读器窗口后重试。"),"profile_lock",e))?;
        #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if profile_lock.metadata().map_err(|e|fs_error("file_metadata",e))?.file_attributes()&0x400!=0{return Err(invalid());}}
        #[cfg(target_os = "android")]
        profile_lock.try_lock().map_err(|_| error("profile_busy", "大观阅读器已在使用此本机资料配置。请关闭另一个阅读器窗口后重试。"))?;
        Ok(Self {record_catalog: Mutex::new(record_query::RecordCatalog::default()), cache, caps: Mutex::new(CapStore::default()), staged: Mutex::new(HashMap::new()), locks: Mutex::new(HashMap::new()), writes: Mutex::new(HashMap::new()), rollback_files: Mutex::new(HashSet::new()), config: Mutex::new(()), operations: Mutex::new(()), _profile_lock:profile_lock})
    }
    fn cap(&self, id: &str) -> Result<Cap> {self.caps.lock().map_err(state_error)?.by_id.get(id).cloned().ok_or_else(||error("unknown_handle","文件夹授权已失效，请重新选择原资料库。"))}
    fn checked(&self,id:&str)->Result<(Cap,Vec<File>)>{let cap=self.cap(id)?;let path=if cap.role==Role::File{cap.path.parent().ok_or_else(invalid)?}else{&cap.path};let pins=pin_chain(path)?;if identity(&cap.root)?!=cap.root_identity{return Err(error("library_identity_changed","资料库位置已变化，请重新选择原资料库。"));}Ok((cap,pins))}
    fn insert(&self, cap: Cap) -> Result<Entry> {
        let mut store=self.caps.lock().map_err(state_error)?;
        let name=cap.path.file_name().map(|n|n.to_string_lossy().to_string()).unwrap_or_else(||"本机文件夹".into());
        let key=(cap.path.clone(),cap.role,cap.root_identity.clone());
        if let Some(id)=store.by_target.get(&key).cloned() {
            let record_query=cap.role==Role::Records;
            let kind=if cap.role==Role::File{"file"}else{"directory"};
            return Ok(Entry{id,name,record_query,kind});
        }
        if store.by_id.len()>=MAX_CAPS {return Err(error("too_many_entries","本次连接的资料库文件过多，请关闭并重新打开 App。"));}
        let id=Uuid::new_v4().to_string();let kind=if cap.role==Role::File{"file"}else{"directory"};let record_query=cap.role==Role::Records;
        store.by_target.insert(key,id.clone());
        store.by_id.insert(id.clone(),cap);
        Ok(Entry{id,name,kind,record_query})
    }
    fn select(&self, path: PathBuf) -> Result<Entry> {let _pins=pin_chain(&path)?;let root_identity=identity(&path)?;self.insert(Cap{root:path.clone(),path,root_identity,role:Role::Selection})}
    #[cfg(any(target_os = "android", test))]
    fn private_parent(&self, app_data: &Path) -> Result<Entry> {
        // app_data is supplied only by Tauri, never by IPC. Resolve Android's
        // /data/user/0 alias before applying normal no-symlink capability rules.
        let root = fs::canonicalize(app_data).map_err(|e|fs_error("private_root",e))?;
        let directory = root.join("libraries");
        reject_links(&directory)?;
        fs::create_dir_all(&directory).map_err(|e|fs_error("private_directory",e))?;
        reject_links(&directory)?;
        self.select(directory)
    }
    #[cfg(any(target_os = "android", test))]
    fn private_ids(&self, app_data: &Path) -> Result<Vec<String>> {
        let parent = fs::canonicalize(app_data).map_err(|e| fs_error("private_root", e))?.join("libraries");
        let _guard = self.config.lock().map_err(state_error)?;
        let grants = self.grants()?;
        let mut ids: Vec<_> = grants.libraries.into_iter()
            .filter(|(id, grant)| library_id(id) && grant.path.parent() == Some(parent.as_path()))
            .map(|(id, _)| id)
            .collect();
        ids.sort_unstable();
        Ok(ids)
    }
    fn lock_library(&self, root: &Path) -> Result<()> {
        let mut locks=self.locks.lock().map_err(state_error)?;if locks.contains_key(root) {return Ok(());}
        let meta=root.join(".transight");let _pins=pin_chain(&meta)?;let path=meta.join("native-session.lock");reject_links(&path)?;
        let mut opts=OpenOptions::new();opts.read(true).write(true).create(true);
        #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;opts.share_mode(0).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);}
        let file=opts.open(path).map_err(|e|fs_context(error("library_busy","资料库正在其他 App 进程中使用，或文件夹不可写。请关闭另一窗口后重新选择。"),"library_lock",e))?;
        #[cfg(target_os = "android")]
        file.try_lock().map_err(|_| error("library_busy", "资料库正在其他 App 进程中使用，请关闭另一窗口后重试。"))?;
        locks.insert(root.to_path_buf(),file);Ok(())
    }
    fn child(&self, parent_id:&str, name:&str, kind:&str, create:bool) -> Result<Entry> {
        if !safe_name(name) {return Err(invalid());}let (parent,_pins)=self.checked(parent_id)?;let path=parent.path.join(name);reject_links(&path)?;
        let (role,is_dir)=match parent.role {
            Role::Selection if name.strip_prefix("Transight-").is_some_and(uuid) => {
                if !create && !self.staged.lock().map_err(state_error)?.contains_key(&path) {return Err(invalid());}
                if create {if path.exists(){return Err(error("exists","所选目录已存在，请重新创建资料库。"));}fs::create_dir(&path).map_err(|e|fs_error("directory_create",e))?;self.staged.lock().map_err(state_error)?.insert(path.clone(),identity(&path)?);}
                (Role::Library,true)
            }
            Role::Selection | Role::Library if name=="transight-library.json" => {if create && !path.exists() && !self.staged.lock().map_err(state_error)?.contains_key(&parent.path){return Err(error("protected_directory","只能在新建的专用资料库中写入标识文件。"));}(Role::File,false)},
            Role::Selection | Role::Library if name==".transight" => {
                if !self.staged.lock().map_err(state_error)?.contains_key(&parent.path) {marker(&parent.path)?;}
                (Role::Meta,true)
            }
            Role::Meta if name=="records" => (Role::Records,true),
            Role::Meta if name=="files" => (Role::Files,true),
            Role::Meta if name.strip_prefix("access-check-").is_some_and(uuid) => (Role::File,false),
            Role::Records if name.len()==64 && name.bytes().all(|b|b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) => (Role::Bucket,true),
            Role::Bucket if record_name(name) => (Role::File,false),
            Role::Files if payload_name(name) => (Role::File,false),
            _=>return Err(invalid()),
        };
        if (kind=="directory")!=is_dir || !matches!(kind,"directory"|"file") {return Err(invalid());}
        let root=if role==Role::Library {path.clone()}else{parent.root.clone()};
        if is_dir {if create && !path.exists(){fs::create_dir(&path).map_err(|e|fs_error("directory_create",e))?;}if !path.is_dir(){return Err(missing());}let _pin=open_directory(&path)?;
            if role==Role::Meta {self.lock_library(&root)?;}
        } else if !create {let _file=read_regular_at(&path,if name=="transight-library.json"{"marker_open"}else{"file_open"})?;}
        // create:true is virtual until the atomic writer commits; never truncate.
        let root_identity=identity(&root)?;self.insert(Cap{path,root,root_identity,role})
    }
    fn list(&self,id:&str) -> Result<Vec<Entry>> {
        let (parent,_pins)=self.checked(id)?;
        if !matches!(parent.role,Role::Records|Role::Files|Role::Bucket|Role::Meta){return Err(invalid());}
        let mut result=Vec::new();
        for item in fs::read_dir(&parent.path).map_err(|e|fs_error("directory_list",e))? {
            let item=item.map_err(|e|fs_error("directory_list",e))?;
            let name=item.file_name().to_string_lossy().to_string();
            let metadata=fs::symlink_metadata(item.path()).map_err(|e|fs_error("path_metadata",e))?;
            let mut linked=metadata.file_type().is_symlink();
            #[cfg(windows)] {use std::os::windows::fs::MetadataExt; linked |= metadata.file_attributes() & 0x400 != 0;}
            if linked {return Err(error("linked_path","资料库包含重定向，请重新选择安全的本机目录。"));}
            if !safe_name(&name) {continue;}
            let is_dir=metadata.is_dir();
            let expected=match parent.role {
                Role::Meta if name=="records" => Some((Role::Records,true)),
                Role::Meta if name=="files" => Some((Role::Files,true)),
                Role::Meta if name.strip_prefix("access-check-").is_some_and(uuid) => Some((Role::File,false)),
                Role::Records if name.len()==64 && name.bytes().all(|b|b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) => Some((Role::Bucket,true)),
                Role::Bucket if record_name(&name) => Some((Role::File,false)),
                Role::Files if payload_name(&name) => Some((Role::File,false)),
                _ => None,
            };
            let Some((role,want_dir))=expected else {continue;};
            if want_dir!=is_dir || (!is_dir && !metadata.is_file()) {continue;}
            let path=parent.path.join(&name);
            if is_dir && role==Role::Meta {self.lock_library(&parent.root)?;}
            result.push(self.insert(Cap{path,root:parent.root.clone(),root_identity:parent.root_identity.clone(),role})?);
        }
        Ok(result)
    }
    fn begin_write(&self,id:&str) -> Result<Selection> {
        let (cap,pins)=self.checked(id)?;if cap.role!=Role::File{return Err(invalid());}let parent=cap.path.parent().ok_or_else(invalid)?;reject_links(&cap.path)?;
        let mut writes=self.writes.lock().map_err(state_error)?;if writes.len()>=8{return Err(error("busy","请等待当前资料写入完成。"));}let id=Uuid::new_v4().to_string();let name=cap.path.file_name().unwrap().to_string_lossy().to_string();
        writes.insert(id.clone(),FolderWriter{scratch:Scratch::new(parent)?,target:cap.path,root:cap.root,root_identity:cap.root_identity,bytes:0,digest:Sha256::new(),_pins:pins});Ok(Selection{id,name})
    }
    fn write(&self,id:&str,offset:u64,bytes:&[u8]) -> Result<u64> {
        if bytes.is_empty()||bytes.len()>CHUNK{return Err(invalid());}let mut writes=self.writes.lock().map_err(state_error)?;let writer=writes.get_mut(id).ok_or_else(invalid)?;
        if offset!=writer.bytes||offset.checked_add(bytes.len() as u64).filter(|n|*n<=LIMIT).is_none(){return Err(error("invalid_offset","资料写入顺序无效。"));}writer.scratch.file()?.write_all(bytes).map_err(|e|fs_error("scratch_write",e))?;writer.digest.update(bytes);writer.bytes+=bytes.len()as u64;Ok(writer.bytes)
    }
    fn finish(&self,id:&str,expected:u64,sha:&str) -> Result<SavedFile> {
        let mut writer=self.writes.lock().map_err(state_error)?.remove(id).ok_or_else(invalid)?;let _pins=pin_chain(writer.target.parent().ok_or_else(invalid)?)?;
        if identity(&writer.root)?!=writer.root_identity{return Err(error("library_identity_changed","资料库位置已变化，原文件未更改。"));}
        let digest=format!("{:x}",writer.digest.clone().finalize());if writer.bytes!=expected||digest!=sha{return Err(error("verification","资料写入校验失败，原文件未更改。"));}
        let is_record=writer.target.file_name().and_then(|n|n.to_str()).is_some_and(record_name);
        writer.scratch.file()?.flush().map_err(|e|fs_error("scratch_write",e))?;
        if !is_record {
            writer.scratch.file()?.sync_all().map_err(|e|fs_error("scratch_sync",e))?;
            if fingerprint(writer.scratch.file()?)? != (expected,digest.clone()){return Err(error("verification","资料临时文件校验失败。"));}
        }
        reject_links(&writer.target)?;
        if writer.target.exists(){if fingerprint(&mut read_regular(&writer.target)?)? !=(expected,digest.clone()){return Err(error("conflict","资料库已有不同内容，两个版本均未覆盖。"));}}
        else {writer.scratch.file.take();commit_file(&writer.scratch.path,&writer.target,!is_record)?;self.rollback_files.lock().map_err(state_error)?.insert(writer.target.clone());}
        // Publishing an append-only record seals its staged values/payloads.
        // Deletion IPC can only roll back this session's unpublished bytes.
        if writer.target.file_name().is_some_and(|n|n.to_string_lossy().starts_with("r-")) {self.rollback_files.lock().map_err(state_error)?.retain(|p|!p.starts_with(&writer.root));}
        Ok(SavedFile{name:writer.target.file_name().unwrap().to_string_lossy().to_string(),bytes:expected,sha256:digest})
    }
    fn remove(&self,parent_id:&str,name:&str,recursive:bool) -> Result<()> {
        if !safe_name(name){return Err(invalid());}let (parent,_pins)=self.checked(parent_id)?;let path=parent.path.join(name);reject_links(&path)?;
        if recursive {
            let mut staged=self.staged.lock().map_err(state_error)?;
            if parent.role!=Role::Selection||!staged.contains_key(&path){return Err(error("protected_library","只能清理本次创建且尚未启用的临时资料库。"));}
            let expected=staged.get(&path).unwrap();let target_pins=pin_chain(&path)?;if &identity(&path)?!=expected{return Err(error("library_identity_changed","临时资料库位置已变化，未执行清理。"));}
            // The entire subtree belongs to this session. Refuse any redirection.
            fn check_tree(path:&Path)->Result<()> {reject_links(path)?;for item in fs::read_dir(path).map_err(io_error)? {let item=item.map_err(|e|fs_error("directory_list",e))?;reject_links(&item.path())?;if item.file_type().map_err(io_error)?.is_dir(){check_tree(&item.path())?;}}Ok(())}
            check_tree(&path)?;self.writes.lock().map_err(state_error)?.retain(|_,w|!w.target.starts_with(&path));self.locks.lock().map_err(state_error)?.remove(&path);drop(target_pins);if &identity(&path)?!=expected{return Err(error("library_identity_changed","临时资料库位置已变化，未执行清理。"));}fs::remove_dir_all(&path).map_err(io_error)?;staged.remove(&path);self.rollback_files.lock().map_err(state_error)?.retain(|p|!p.starts_with(&path));
            {
                let mut store=self.caps.lock().map_err(state_error)?;
                store.by_id.retain(|_,c|!c.path.starts_with(&path));
                store.by_target.retain(|(p,_,_),_|!p.starts_with(&path));
            }
            return Ok(());
        }
        if !matches!(parent.role,Role::Bucket|Role::Files|Role::Meta){return Err(invalid());}let entry=self.child(parent_id,name,"file",false)?;let cap=self.cap(&entry.id)?;let mut rollback=self.rollback_files.lock().map_err(state_error)?;if !rollback.contains(&cap.path){return Err(error("protected_record","已有资料或已发布版本不能直接删除。"));}fs::remove_file(&cap.path).map_err(|e|if e.kind()==std::io::ErrorKind::NotFound{missing()}else{io_error(e)})?;rollback.remove(&cap.path);Ok(())
    }
    fn grants(&self)->Result<Grants>{let path=self.cache.join("folder-grants-v1.json");if !path.exists(){return Ok(Grants::default());}let mut file=read_regular_at(&path,"grants_open")?;if file.metadata().map_err(|e|fs_error("grants_metadata",e))?.len()>1024*1024{return Err(invalid());}let mut bytes=Vec::new();file.read_to_end(&mut bytes).map_err(|e|fs_error("grants_read",e))?;serde_json::from_slice(&bytes).map_err(|_|invalid())}
    fn remember(&self,id:&str,library:&str)->Result<()> {
        if !library_id(library){return Err(invalid());}let (cap,_pins)=self.checked(id)?;if !matches!(cap.role,Role::Selection|Role::Library)||marker(&cap.path)?!=library{return Err(invalid());}self.lock_library(&cap.path)?;let _guard=self.config.lock().map_err(state_error)?;let mut grants=self.grants()?;grants.libraries.insert(library.into(),Grant{identity:identity(&cap.path)?,path:cap.path.clone()});
        let mut scratch=Scratch::new(&self.cache)?;let bytes=serde_json::to_vec(&grants).map_err(io_error)?;scratch.file()?.write_all(&bytes).map_err(|e|fs_error("scratch_write",e))?;scratch.file()?.sync_all().map_err(|e|fs_error("scratch_sync",e))?;scratch.file.take();let target=self.cache.join("folder-grants-v1.json");reject_links(&target)?;
        #[cfg(windows)] {use std::os::windows::ffi::OsStrExt;use windows_sys::Win32::Storage::FileSystem::{MoveFileExW,MOVEFILE_REPLACE_EXISTING,MOVEFILE_WRITE_THROUGH};let a:Vec<u16>=windows_path(&scratch.path).encode_wide().chain(Some(0)).collect();let b:Vec<u16>=windows_path(&target).encode_wide().chain(Some(0)).collect();if unsafe{MoveFileExW(a.as_ptr(),b.as_ptr(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)}==0{return Err(fs_error("grants_commit",std::io::Error::last_os_error()));}}
        #[cfg(not(windows))] fs::rename(&scratch.path,&target).map_err(|e|fs_error("grants_commit",e))?;
        self.staged.lock().map_err(state_error)?.remove(&cap.path);Ok(())
    }
    fn location(&self, library: &str) -> Result<String> {
        let entry = self.restore(library)?.ok_or_else(|| error("unknown_library", "请先连接资料文件夹。"))?;
        let (cap, _pins) = self.checked(&entry.id)?;
        let location = cap.path.to_string_lossy();
        #[cfg(windows)]
        let location = if let Some(unc) = location.strip_prefix(r"\\?\UNC\") {format!(r"\\{}", unc)}
            else {location.strip_prefix(r"\\?\").unwrap_or(&location).to_owned()};
        #[cfg(not(windows))]
        let location = location.into_owned();
        Ok(location)
    }
    fn restore(&self,library:&str)->Result<Option<Entry>> {
        if !library_id(library){return Err(invalid());}let _guard=self.config.lock().map_err(state_error)?;let grants=self.grants()?;let Some(grant)=grants.libraries.get(library)else{return Ok(None)};let _pins=pin_chain(&grant.path)?;
        if identity(&grant.path)?!=grant.identity||marker(&grant.path)?!=library{return Err(error("library_identity_changed","原资料库位置或标识已变化，请重新选择原资料库。"));}self.lock_library(&grant.path)?;self.insert(Cap{path:grant.path.clone(),root:grant.path.clone(),root_identity:grant.identity.clone(),role:Role::Library}).map(Some)
    }
}

/// A dialog reserves only the dialog slot, never the directory operation lock.
/// The reservation resets on cancellation, error, or a dropped command future.
struct FolderDialogReservation<'a>(&'a Mutex<bool>);
impl<'a> FolderDialogReservation<'a> {
    fn claim(dialog: &'a Mutex<bool>) -> Result<Self> {
        let mut busy = dialog.lock().map_err(state_error)?;
        if *busy {return Err(error("busy", "请先完成当前文件选择。"));}
        *busy = true;
        Ok(Self(dialog))
    }
}
impl Drop for FolderDialogReservation<'_> {
    fn drop(&mut self) {
        if let Ok(mut busy) = self.0.lock() {*busy = false;}
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work).await
        .map_err(|_| error("file_io", "本地文件操作未完成，请重试。"))?
}

pub mod commands {
use super::*;
use tauri::Manager;

/// Blocking file IO and lock contention run outside the WebView/main thread.
/// All existing directory capability, identity and atomic-write checks remain.
async fn operation<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&FileService) -> Result<T> + Send + 'static,
) -> Result<T> {
    blocking(move || {
        let state = app.state::<FileService>();
        let _operation = state.folders.operations.lock().map_err(state_error)?;
        work(&state)
    }).await
}

#[tauri::command]
pub async fn native_folder_pick(window: WebviewWindow, app: AppHandle, state: State<'_, FileService>) -> Result<Option<Entry>> {
    check_window(&window)?;
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let _ = state;
        let root = app.path().app_data_dir().map_err(io_error)?;
        return operation(app, move |state| state.folders.private_parent(&root).map(Some)).await;
    }
    #[cfg(any(target_os = "windows", target_os = "linux", target_os = "macos"))]
    {
    let reservation = FolderDialogReservation::claim(&state.dialog)?;
    let dialog = app.dialog().file().set_title("选择大观阅读器资料库文件夹或新资料库的保存位置");
    #[cfg(any(target_os="windows", target_os="linux", target_os="macos"))]
    let dialog = dialog.set_parent(&window);
    let (send, mut receive) = tauri::async_runtime::channel(1);
    // The callback-based picker lets native/UI and file-save events keep running
    // while the user is choosing a directory.
    dialog.pick_folder(move |selected| {let _ = send.try_send(selected);});
    let selected = receive.recv().await.ok_or_else(|| error("dialog_closed", "文件夹选择未完成，请重试。"))?;
    drop(reservation);
    operation(app, move |state| {
        selected.map(|path| path.as_path()
            .ok_or_else(|| error("unsupported", "此平台尚未支持普通文件夹资料库。"))
            .and_then(|path| state.folders.select(path.to_path_buf()))).transpose()
    }).await
    }
    #[cfg(not(any(target_os = "android", target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        let _ = (app, state);
        Err(error("unsupported", "此平台尚未支持资料库目录。"))
    }
}
#[tauri::command]
pub async fn native_folder_private_ids(window: WebviewWindow, app: AppHandle) -> Result<Vec<String>> {
    check_window(&window)?;
    #[cfg(target_os = "android")]
    {
        let root = app.path().app_data_dir().map_err(io_error)?;
        operation(app, move |state| state.folders.private_ids(&root)).await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err(error("unsupported", "此设备使用文件夹资料库。"))
    }
}

#[tauri::command]
pub async fn native_folder_restore(window: WebviewWindow, app: AppHandle, library_id: String) -> Result<Option<Entry>> {
    check_window(&window)?;
    operation(app, move |state| state.folders.restore(&library_id)).await
}
#[tauri::command]
pub async fn native_folder_location(window: WebviewWindow, app: AppHandle, library_id: String) -> Result<String> {
    check_window(&window)?;
    operation(app, move |state| state.folders.location(&library_id)).await
}
#[tauri::command]
pub async fn native_folder_remember(window: WebviewWindow, app: AppHandle, id: String, library_id: String) -> Result<()> {
    check_window(&window)?;
    operation(app, move |state| state.folders.remember(&id, &library_id)).await
}
#[tauri::command]
pub async fn native_folder_child(window: WebviewWindow, app: AppHandle, id: String, name: String, kind: String, create: bool) -> Result<Entry> {
    check_window(&window)?;
    operation(app, move |state| state.folders.child(&id, &name, &kind, create)).await
}
#[tauri::command]
pub async fn native_folder_list(window: WebviewWindow, app: AppHandle, id: String) -> Result<Vec<Entry>> {
    check_window(&window)?;
    operation(app, move |state| state.folders.list(&id)).await
}
#[tauri::command]
pub async fn native_folder_has_research_files(window: WebviewWindow, app: AppHandle, id: String, files: String, keys: Vec<String>) -> Result<Vec<Option<bool>>> {
    check_window(&window)?;
    operation(app, move |state| state.folders.has_research_files(&id,&files,&keys)).await
}
#[tauri::command]
pub async fn native_folder_query_records(window: WebviewWindow, app: AppHandle, id: String, prefix: String,
    exact: Option<String>, after: Option<String>, limit: Option<usize>, revisions_only: bool) -> Result<Option<Vec<IndexedRecord>>> {
    check_window(&window)?;
    operation(app, move |state| state.folders.query_records(&id, &prefix, exact.as_deref(), after.as_deref(), limit, revisions_only)).await
}
#[tauri::command]
pub async fn native_folder_record_head(window: WebviewWindow, app: AppHandle, id: String, key: String) -> Result<RecordHead> {
    check_window(&window)?;
    operation(app, move |state| state.folders.record_head(&id, &key)).await
}
#[tauri::command]
pub async fn native_folder_commit_record(window: WebviewWindow, app: AppHandle, id: String, key: String,
    record_id: String, parents: Vec<String>, at: f64, deleted: bool, batch: Option<String>, value_json: Option<String>) -> Result<()> {
    check_window(&window)?;
    operation(app, move |state| state.folders.commit_record(&id, &key, &record_id, &parents, at, deleted, batch.as_deref(), value_json.as_deref())).await
}

#[tauri::command]
pub async fn native_folder_read_begin(window: WebviewWindow, app: AppHandle, id: String) -> Result<ReadFile> {
    check_window(&window)?;
    operation(app, move |state| {
        let (cap, _pins) = state.folders.checked(&id)?;
        if cap.role != Role::File {return Err(invalid());}
        let mut source = read_regular(&cap.path)?;
        let (reader, sha256) = state.snapshot_source(&mut source)?;
        let bytes = reader.bytes;
        let id = Uuid::new_v4().to_string();
        let mut readers = state.readers.lock().map_err(state_error)?;
        if readers.len() >= MAX_READERS {return Err(error("busy", "请等待当前资料读取完成。"));}
        readers.insert(id.clone(), reader);
        Ok(ReadFile {id, name: cap.path.file_name().unwrap().to_string_lossy().into(), bytes, sha256})
    }).await
}
#[tauri::command]
pub async fn native_folder_write_begin(window: WebviewWindow, app: AppHandle, id: String) -> Result<Selection> {
    check_window(&window)?;
    operation(app, move |state| state.folders.begin_write(&id)).await
}
#[tauri::command]
pub async fn native_folder_write(window: WebviewWindow, app: AppHandle, id: String, offset: u64, bytes: Vec<u8>) -> Result<u64> {
    check_window(&window)?;
    operation(app, move |state| state.folders.write(&id, offset, &bytes)).await
}
#[tauri::command]
pub async fn native_folder_write_finish(window: WebviewWindow, app: AppHandle, id: String, expected_bytes: u64, expected_sha256: String) -> Result<SavedFile> {
    check_window(&window)?;
    operation(app, move |state| state.folders.finish(&id, expected_bytes, &expected_sha256)).await
}
#[tauri::command]
pub async fn native_folder_write_abort(window: WebviewWindow, app: AppHandle, id: String) -> Result<()> {
    check_window(&window)?;
    operation(app, move |state| {state.folders.writes.lock().map_err(state_error)?.remove(&id); Ok(())}).await
}
#[tauri::command]
pub async fn native_folder_remove(window: WebviewWindow, app: AppHandle, id: String, name: String, recursive: bool) -> Result<()> {
    check_window(&window)?;
    operation(app, move |state| state.folders.remove(&id, &name, recursive)).await
}
}
pub use commands::*;

#[cfg(test)] mod tests;
