//! User-selected backup files. No IPC command accepts a filesystem path or URI.
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs::{self, File, OpenOptions}, io::{Read, Seek, SeekFrom, Write}, path::{Path, PathBuf}, sync::Mutex};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_fs::FsExt;
use uuid::Uuid;
pub mod folder;

const CHUNK: usize = 256 * 1024;
const LIMIT: u64 = 32 * 1024 * 1024 * 1024;
const MAX_READERS: usize = 128;
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileError {
    pub code: &'static str, pub message: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub operation: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub os_code: Option<i32>,
}
type Result<T> = std::result::Result<T, FileError>;
fn error(code: &'static str, message: &'static str) -> FileError { FileError {code, message, operation: None, os_code: None} }
// Only fixed operation names and numeric OS codes leave this service. Never
// serialize an OS error's Debug/Display text, filesystem paths, or file bytes.
fn fs_context(mut failure: FileError, operation: &'static str, source: std::io::Error) -> FileError {
    failure.operation = Some(operation);failure.os_code = source.raw_os_error();failure
}
fn fs_error(operation: &'static str, source: std::io::Error) -> FileError {
    fs_context(io_error(()),operation,source)
}
fn state_error<T>(_: std::sync::PoisonError<T>) -> FileError {
    let mut failure=io_error(());failure.operation=Some("service_state");failure
}
fn io_error(_: impl std::fmt::Debug) -> FileError { let mut failure=error("file_io", "本地文件操作未完成，请重试。");failure.operation=Some("file_operation");failure }
fn check_window(window: &WebviewWindow) -> Result<()> {
    let url = window.url().map_err(io_error)?;
    let bundled = (url.scheme() == "tauri" && url.host_str() == Some("localhost")) ||
        (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost") && url.port().is_none());
    let dev = cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(1420);
    if window.label() != "main" || (!bundled && !dev) || !url.username().is_empty() || url.password().is_some() {
        return Err(error("forbidden", "此窗口不能访问本机文件。"));
    }
    Ok(())
}
fn file_extension(name: &str) -> Option<&str> {
    let (base, extension) = name.rsplit_once('.')?;
    (!base.trim_matches(['.', ' ']).is_empty()).then_some(extension)
}
fn save_extension(name: &str) -> Option<&'static str> {
    if name.len() > 160 || !name.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' ')) {
        return None;
    }
    let extension = file_extension(name)?;
    ["zip", "md"].into_iter().find(|allowed| extension.eq_ignore_ascii_case(allowed))
}
fn verify_save_extension(name: &str, expected: &str) -> Result<()> {
    if file_extension(name).is_some_and(|extension| extension.eq_ignore_ascii_case(expected)) {
        return Ok(());
    }
    Err(error("invalid_name", "请选择与导出类型相同的 .zip 或 .md 文件名。"))
}
fn reject_links(path: &Path) -> Result<()> {
    if !path.is_absolute() { return Err(error("invalid_path", "请选择本机绝对路径。")); }
    for ancestor in path.ancestors() {
        if !ancestor.exists() { continue; }
        let metadata = fs::symlink_metadata(ancestor).map_err(|e|fs_error("path_metadata",e))?;
        let mut link = metadata.file_type().is_symlink();
        #[cfg(windows)] {
            use std::os::windows::fs::MetadataExt;
            link |= metadata.file_attributes() & 0x400 != 0;
        }
        if link {return Err(error("linked_path", "请选择不经过链接或重定向文件夹的保存位置。"));}
    }
    Ok(())
}
fn fingerprint(file: &mut File) -> Result<(u64, String)> {
    file.seek(SeekFrom::Start(0)).map_err(|e|fs_error("file_seek",e))?;
    let mut digest = Sha256::new();let mut total = 0u64;let mut chunk = [0; CHUNK];
    loop {let n = file.read(&mut chunk).map_err(|e|fs_error("file_read",e))?;if n == 0 {break;}total += n as u64;if total > LIMIT {return Err(error("too_large", "单个资料包最多支持 32 GiB。"));}digest.update(&chunk[..n]);}
    file.seek(SeekFrom::Start(0)).map_err(|e|fs_error("file_seek",e))?;
    Ok((total, format!("{:x}", digest.finalize())))
}
struct Scratch { path: PathBuf, file: Option<File> }
impl Scratch {
    fn new(parent: &Path) -> Result<Self> {
        reject_links(parent)?;
        for _ in 0..4 {
            let path = parent.join(format!(".transight-{}.partial", Uuid::new_v4()));
            let mut options = OpenOptions::new();options.read(true).write(true).create_new(true);
            #[cfg(unix)] {use std::os::unix::fs::OpenOptionsExt;options.mode(0o600);}
            match options.open(&path) {Ok(file) => return Ok(Self {path, file: Some(file)}), Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue, Err(e) => return Err(fs_error("scratch_create",e))}
        }
        Err(error("file_collision", "无法创建独立的临时文件，请重试。"))
    }
    fn file(&mut self) -> Result<&mut File> {self.file.as_mut().ok_or_else(|| error("closed", "文件已关闭。"))}
}
impl Drop for Scratch {fn drop(&mut self) {self.file.take();let _ = fs::remove_file(&self.path);}}
struct Writer {scratch: Scratch, target: FilePath, name: String, bytes: u64, digest: Sha256}
struct Reader {scratch: Scratch, bytes: u64}
pub struct FileService {cache: PathBuf, writers: Mutex<HashMap<String, Writer>>, readers: Mutex<HashMap<String, Reader>>, dialog: Mutex<bool>, folders: folder::FolderService}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {pub id: String, pub name: String}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedSelection {pub id: String, pub name: String, pub bytes: u64, pub sha256: String}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {pub name: String, pub bytes: u64, pub sha256: String}
impl FileService {
    pub fn new(cache: PathBuf) -> Result<Self> {
        reject_links(&cache)?;fs::create_dir_all(&cache).map_err(|e|fs_error("cache_create",e))?;reject_links(&cache)?;
        let folders = folder::FolderService::new(cache.clone())?;
        Ok(Self {cache, writers: Mutex::new(HashMap::new()), readers: Mutex::new(HashMap::new()), dialog: Mutex::new(false), folders})
    }
    fn start_write(&self, target: FilePath, name: String) -> Result<Selection> {
        let parent = if let Some(path) = target.as_path() {
            reject_links(path)?;
            if fs::symlink_metadata(path).is_ok() {return Err(error("exists", "此文件已存在。为保留旧备份，请选择一个新文件名。"));}
            path.parent().ok_or_else(|| error("invalid_path", "保存位置无效。"))?.to_path_buf()
        } else {
            #[cfg(not(target_os = "android"))] return Err(error("invalid_path", "不支持这个保存位置。"));
            #[cfg(target_os = "android")] {self.cache.clone()}
        };
        let mut writers = self.writers.lock().map_err(state_error)?;
        if writers.len() >= 2 {return Err(error("busy", "请先完成或取消当前文件保存。"));}
        let id = Uuid::new_v4().to_string();
        writers.insert(id.clone(), Writer {scratch: Scratch::new(&parent)?, target, name: name.clone(), bytes: 0, digest: Sha256::new()});
        Ok(Selection {id, name})
    }
    fn write(&self, id: &str, offset: u64, bytes: &[u8]) -> Result<u64> {
        if bytes.is_empty() || bytes.len() > CHUNK {return Err(error("invalid_chunk", "文件写入块大小无效。"));}
        let mut writers = self.writers.lock().map_err(state_error)?;
        let writer = writers.get_mut(id).ok_or_else(|| error("unknown_handle", "文件保存已结束或失效。"))?;
        if offset != writer.bytes {
            return Err(error("invalid_offset", "资料包写入顺序无效。"));
        }
        if offset.checked_add(bytes.len() as u64).filter(|n| *n <= LIMIT).is_none() {
            return Err(error("too_large", "单个资料包最多支持 32 GiB。"));
        }
        writer.scratch.file()?.write_all(bytes).map_err(|e|fs_error("scratch_write",e))?;
        writer.digest.update(bytes);writer.bytes += bytes.len() as u64;Ok(writer.bytes)
    }
    fn take_writer(&self, id: &str, expected: u64) -> Result<(Writer, String)> {
        let mut writer = self.writers.lock().map_err(state_error)?.remove(id).ok_or_else(|| error("unknown_handle", "文件保存已结束或失效。"))?;
        if writer.bytes != expected {return Err(error("incomplete", "资料包尚未完整写入，未保存文件。"));}
        writer.scratch.file()?.flush().map_err(|e|fs_error("scratch_flush",e))?;writer.scratch.file()?.sync_all().map_err(|e|fs_error("scratch_sync",e))?;
        let digest = format!("{:x}", writer.digest.clone().finalize());
        let actual = fingerprint(writer.scratch.file()?)?;
        if actual != (expected, digest.clone()) {return Err(error("verification", "临时资料包字节校验失败，未替换已有文件。"));}
        Ok((writer, digest))
    }
    fn snapshot_source(&self, source: &mut File) -> Result<(Reader, String)> {
        let mut scratch = Scratch::new(&self.cache)?;
        let copied = std::io::copy(&mut source.take(LIMIT + 1), scratch.file()?).map_err(|e|fs_error("snapshot_copy",e))?;
        if copied > LIMIT {return Err(error("too_large", "单个资料包最多支持 32 GiB。"));}
        scratch.file()?.flush().map_err(|e|fs_error("scratch_flush",e))?;
        let (bytes, digest) = fingerprint(scratch.file()?)?;
        Ok((Reader {scratch, bytes}, digest))
    }
    fn read(&self, id: &str, offset: u64, length: usize) -> Result<Vec<u8>> {
        if length == 0 || length > CHUNK {return Err(error("invalid_chunk", "文件读取块大小无效。"));}
        let mut readers = self.readers.lock().map_err(state_error)?;
        let reader = readers.get_mut(id).ok_or_else(|| error("unknown_handle", "所选文件已释放，请重新选择。"))?;
        if offset.checked_add(length as u64).filter(|n| *n <= reader.bytes).is_none() {return Err(error("invalid_range", "文件读取范围无效。"));}
        let file = reader.scratch.file()?;file.seek(SeekFrom::Start(offset)).map_err(|e|fs_error("snapshot_seek",e))?;let mut bytes = vec![0; length];file.read_exact(&mut bytes).map_err(|e|fs_error("snapshot_read",e))?;Ok(bytes)
    }
}
fn dialog_name(path: &FilePath, suggested: &str) -> String {
    path.as_path().and_then(Path::file_name).map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| suggested.to_owned())
}

fn save_dialog_name(path: &FilePath) -> Result<String> {
    if let Some(name) = path.as_path().and_then(Path::file_name) {
        return Ok(name.to_string_lossy().into_owned());
    }
    #[cfg(target_os = "android")]
    if let FilePath::Url(uri) = path {
        if uri.scheme() == "content" {
            return android_document_name(uri.as_str()).map_err(|_| error("invalid_name", "无法确认所选文件的名称，请换一个保存位置。"));
        }
    }
    Err(error("invalid_name", "无法确认所选文件的名称，请换一个保存位置。"))
}

#[cfg(target_os = "android")]
fn android_document_name(uri: &str) -> jni::errors::Result<String> {
    use jni::objects::{JObject, JString, JValue};

    // Tao owns the JavaVM and a global Application Context reference for the
    // app lifetime. The only URI passed here is the system save dialog result.
    let context = ndk_context::android_context();
    let vm = unsafe { jni::JavaVM::from_raw(context.vm().cast()) }?;
    let mut env = vm.attach_current_thread()?;
    let result = env.with_local_frame(16, |env| {
        let application = unsafe { JObject::from_raw(context.context().cast()) };
        let resolver = env.call_method(&application, "getContentResolver", "()Landroid/content/ContentResolver;", &[])?.l()?;
        let uri_text = env.new_string(uri)?;
        let parsed = env.call_static_method(
            "android/net/Uri", "parse", "(Ljava/lang/String;)Landroid/net/Uri;",
            &[JValue::Object(&uri_text)],
        )?.l()?;
        let null = JObject::null();
        let projection = env.new_object_array(1, "java/lang/String", &null)?;
        let display_name = env.new_string("_display_name")?;
        env.set_object_array_element(&projection, 0, &display_name)?;
        let cursor = env.call_method(
            &resolver, "query",
            "(Landroid/net/Uri;[Ljava/lang/String;Ljava/lang/String;[Ljava/lang/String;Ljava/lang/String;)Landroid/database/Cursor;",
            &[JValue::Object(&parsed), JValue::Object(&projection), JValue::Object(&null),
                JValue::Object(&null), JValue::Object(&null)],
        )?.l()?;
        if cursor.is_null() {
            return Err(jni::errors::Error::NullPtr("document cursor"));
        }
        let name = (|| {
            if !env.call_method(&cursor, "moveToFirst", "()Z", &[])?.z()? {
                return Err(jni::errors::Error::NullPtr("document display name"));
            }
            let name = JString::from(env.call_method(&cursor, "getString", "(I)Ljava/lang/String;", &[JValue::Int(0)])?.l()?);
            env.get_string(&name).map(Into::into)
        })();
        if env.exception_check()? { env.exception_clear()?; }
        env.call_method(&cursor, "close", "()V", &[])?;
        name
    });
    if env.exception_check()? { env.exception_clear()?; }
    result
}

#[cfg(windows)]
fn windows_path(path: &Path) -> std::ffi::OsString {
    // std::fs supports long paths, while raw Win32 moves require the extended
    // prefix as well (record bucket paths routinely exceed MAX_PATH).
    use std::os::windows::ffi::OsStrExt;
    // Unlike std::fs, verbatim Win32 paths do not translate forward slashes.
    // PathBuf::join("cache/native-backup-transfer") retains those separators;
    // adding \\?\ first would make grants commits fail with ERROR_INVALID_NAME.
    // Existing verbatim paths retain their exact semantics. Normalize separator
    // code units only for ordinary paths, preserving all Unicode/WTF-16 data.
    let raw: Vec<u16> = path.as_os_str().encode_wide().collect();
    if raw.starts_with(&[92, 92, 63, 92]) {return path.as_os_str().to_owned();}
    let raw: Vec<u16> = raw.into_iter().map(|unit|if unit==47 {92}else{unit}).collect();
    use std::os::windows::ffi::OsStringExt;
    let mut result = vec![92, 92, 63, 92];
    if raw.starts_with(&[92, 92]) {result.extend_from_slice(&[85, 78, 67, 92]);result.extend_from_slice(&raw[2..]);} else {result.extend_from_slice(&raw);}
    std::ffi::OsString::from_wide(&result)
}
#[cfg(windows)]
fn commit_file(source: &Path, target: &Path, write_through: bool) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};
    let a: Vec<u16> = windows_path(source).encode_wide().chain(Some(0)).collect();
    let b: Vec<u16> = windows_path(target).encode_wide().chain(Some(0)).collect();
    let flags = if write_through { MOVEFILE_WRITE_THROUGH } else { 0 };
    // No REPLACE_EXISTING: another process creating the target cannot lose data.
    if unsafe {MoveFileExW(a.as_ptr(), b.as_ptr(), flags)} == 0 {
        #[cfg(test)] eprintln!("synthetic commit error: {}", std::io::Error::last_os_error());
        return Err(error("commit_failed", "无法完成原子保存。已有文件保持不变，请选择新文件名或其他位置。"));
    }Ok(())
}
#[cfg(windows)]
fn commit_new(source: &Path, target: &Path) -> Result<()> {
    commit_file(source, target, true)
}
#[cfg(not(windows))]
fn commit_file(source: &Path, target: &Path, _write_through: bool) -> Result<()> {
    commit_new(source, target)
}
#[cfg(target_os = "android")]
fn commit_new(source: &Path, target: &Path) -> Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let source = CString::new(source.as_os_str().as_bytes()).map_err(|_| error("invalid_path", "保存路径无效。"))?;
    let target = CString::new(target.as_os_str().as_bytes()).map_err(|_| error("invalid_path", "保存路径无效。"))?;
    // Android SELinux denies hard links for untrusted apps. Rename the fully
    // synced sibling scratch file atomically, and never replace a raced target.
    // Use the syscall so older Android libc versions need no renameat2 symbol.
    let result = unsafe {libc::syscall(libc::SYS_renameat2,
        libc::AT_FDCWD, source.as_ptr(), libc::AT_FDCWD, target.as_ptr(), libc::RENAME_NOREPLACE)};
    if result == 0 {return Ok(());}
    let cause = std::io::Error::last_os_error();
    let failure = if matches!(cause.raw_os_error(), Some(libc::ENOSYS | libc::EINVAL | libc::EOPNOTSUPP)) {
        error("atomic_unsupported", "当前 Android 存储不支持安全原子保存，原文件未更改。")
    } else {
        error("commit_failed", "无法完成原子保存。已有文件保持不变，请选择新文件名或其他位置。")
    };
    Err(fs_context(failure, "atomic_rename", cause))
}
#[cfg(not(any(windows, target_os = "android")))]
fn commit_new(source: &Path, target: &Path) -> Result<()> {fs::hard_link(source, target).map_err(|_| error("commit_failed", "无法完成原子保存。已有文件保持不变，请选择新文件名或其他位置。"))?;fs::remove_file(source).map_err(io_error)}

pub mod commands {
use super::*;
#[tauri::command]
pub async fn native_files_save_begin(window: WebviewWindow, app: AppHandle, state: State<'_, FileService>, suggested_name: String) -> Result<Option<Selection>> {
    check_window(&window)?;
    let extension = save_extension(&suggested_name).ok_or_else(|| error("invalid_name", "导出文件名无效。"))?;
    let mut active = state.dialog.lock().map_err(state_error)?;
    if *active {return Err(error("busy", "请先完成当前文件选择。"));}*active = true;drop(active);
    let (title, filter) = if extension == "zip" {
        ("保存大观阅读器资料包（请选择新文件名）", "阅读器 ZIP 资料包")
    } else {
        ("保存阅读记录", "Markdown")
    };
    let dialog = app.dialog().file().set_title(title).add_filter(filter, &[extension]).set_file_name(&suggested_name);
    #[cfg(any(target_os = "windows", target_os = "linux", target_os = "macos"))]
    let dialog = dialog.set_parent(&window);
    let chosen = dialog.blocking_save_file();
    *state.dialog.lock().map_err(state_error)? = false;
    chosen.map(|target| {
        let name = save_dialog_name(&target)?;
        verify_save_extension(&name, extension)?;
        state.start_write(target, name)
    }).transpose()
}
#[tauri::command]
pub fn native_files_save_write(window: WebviewWindow, state: State<'_, FileService>, id: String, offset: u64, bytes: Vec<u8>) -> Result<u64> {check_window(&window)?;state.write(&id, offset, &bytes)}
#[tauri::command]
pub fn native_files_save_abort(window: WebviewWindow, state: State<'_, FileService>, id: String) -> Result<()> {check_window(&window)?;state.writers.lock().map_err(state_error)?.remove(&id);Ok(())}

#[tauri::command]
pub async fn native_files_save_finish(window: WebviewWindow, app: AppHandle, state: State<'_, FileService>, id: String, expected_bytes: u64, expected_sha256: String) -> Result<SavedFile> {
    check_window(&window)?;
    let (mut writer, digest) = state.take_writer(&id, expected_bytes)?;
    if expected_sha256 != digest {return Err(error("transfer_verification", "资料包传输校验失败，未保存文件。"));}
    if let Some(target) = writer.target.as_path() {
        reject_links(target)?;
        writer.scratch.file.take();
        commit_new(&writer.scratch.path, target)?;
        let mut saved = File::open(target).map_err(io_error)?;
        if fingerprint(&mut saved)? != (expected_bytes, digest.clone()) {return Err(error("verification", "保存后的文件校验失败，请重新导出。"));}
    } else {
        #[cfg(not(target_os = "android"))] return Err(error("unsupported", "这个系统不支持此保存位置。"));
        #[cfg(target_os = "android")] {
            // Android's system create-document provider owns the destination URI.
            // Stage first; provider writes cannot promise an atomic replacement.
            let mut options = tauri_plugin_fs::OpenOptions::new();options.read(false).write(true).truncate(true);
            let mut target = app.fs().open(writer.target.clone(), options).map_err(io_error)?;
            std::io::copy(writer.scratch.file()?, &mut target).map_err(io_error)?;
            target.flush().map_err(io_error)?;target.sync_all().map_err(io_error)?;drop(target);
            let mut read_options = tauri_plugin_fs::OpenOptions::new();read_options.read(true);
            let mut saved = app.fs().open(writer.target.clone(), read_options).map_err(io_error)?;
            if fingerprint(&mut saved)? != (expected_bytes, digest.clone()) {return Err(error("verification", "文档提供程序保存后的字节校验失败，请重新导出。"));}
        }
    }
    let _ = app;Ok(SavedFile {name: writer.name.clone(), bytes: expected_bytes, sha256: digest})
}

#[tauri::command]
pub async fn native_files_pick_imports(window: WebviewWindow, app: AppHandle, state: State<'_, FileService>) -> Result<Option<Vec<ImportedSelection>>> {
    check_window(&window)?;
    let mut active = state.dialog.lock().map_err(state_error)?;if *active {return Err(error("busy", "请先完成当前文件选择。"));}*active = true;drop(active);
    let dialog = app.dialog().file().set_title("选择大观阅读器 ZIP 资料包").add_filter("阅读器 ZIP 资料包", &["zip"]);
    #[cfg(any(target_os = "windows", target_os = "linux", target_os = "macos"))]
    let dialog = dialog.set_parent(&window);
    let selected = dialog.blocking_pick_file();
    *state.dialog.lock().map_err(state_error)? = false;
    let Some(path) = selected else { return Ok(None) };
    if let Some(local) = path.as_path() {
        reject_links(local)?;
        if std::fs::metadata(local).map_err(io_error)?.len() > LIMIT {
            return Err(error("too_large", "单个资料包最多支持 32 GiB。"));
        }
    }
    let name = dialog_name(&path, "Transight-Open.zip");
    if !name.to_lowercase().ends_with(".zip") {
        return Err(error("invalid_name", "请选择 ZIP 资料包。"));
    }
    let mut readers = state.readers.lock().map_err(state_error)?;
    if !readers.is_empty() {
        return Err(error("busy", "请先完成或取消当前资料包导入。"));
    }
    let mut options = tauri_plugin_fs::OpenOptions::new();
    options.read(true);
    let mut source = app.fs().open(path, options).map_err(io_error)?;
    let (reader, sha256) = state.snapshot_source(&mut source)?;
    let id = Uuid::new_v4().to_string();
    let descriptor = ImportedSelection {id: id.clone(), name, bytes: reader.bytes, sha256};
    readers.insert(id, reader);
    Ok(Some(vec![descriptor]))
}
#[tauri::command]
pub fn native_files_read_import(window: WebviewWindow, state: State<'_, FileService>, id: String, offset: u64, length: usize) -> Result<Vec<u8>> {
    check_window(&window)?;
    state.read(&id, offset, length)
}
#[tauri::command]
pub fn native_files_release_import(window: WebviewWindow, state: State<'_, FileService>, id: String) -> Result<()> {check_window(&window)?;state.readers.lock().map_err(state_error)?.remove(&id);Ok(())}

}
pub use commands::{native_files_save_begin, native_files_save_write, native_files_save_finish, native_files_save_abort, native_files_pick_imports, native_files_read_import, native_files_release_import};

#[cfg(test)]
mod tests;
