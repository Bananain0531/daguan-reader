use super::*;

#[test]#[cfg(windows)]
fn verbatim_windows_paths_normalize_separators_preserving_unicode_unc_and_existing_prefixes() {
    for (input,expected) in [
        (r"C:\资料\cache/native-backup-transfer\grants.json",r"\\?\C:\资料\cache\native-backup-transfer\grants.json"),
        (r"C:/资料/cache/grants.json",r"\\?\C:\资料\cache\grants.json"),
        (r"\\server\share\资料/cache/grants.json",r"\\?\UNC\server\share\资料\cache\grants.json"),
        (r"//server/share/资料/cache/grants.json",r"\\?\UNC\server\share\资料\cache\grants.json"),
        (r"\\?\C:\资料\cache\grants.json",r"\\?\C:\资料\cache\grants.json"),
        (r"\\?\UNC\server\share\资料\grants.json",r"\\?\UNC\server\share\资料\grants.json"),
        (r"\\?\C:\资料/cache\grants.json",r"\\?\C:\资料/cache\grants.json"),
        (r"\\?\UNC\server\share/资料\grants.json",r"\\?\UNC\server\share/资料\grants.json"),
    ] {assert_eq!(windows_path(Path::new(input)),std::ffi::OsString::from(expected));}
    use std::os::windows::ffi::{OsStrExt,OsStringExt};
    let raw=[67,58,92,0xd800,47,0xdfff];
    let path=std::ffi::OsString::from_wide(&raw);
    assert_eq!(windows_path(Path::new(&path)).encode_wide().collect::<Vec<_>>(),vec![92,92,63,92,67,58,92,0xd800,92,0xdfff]);
    let verbatim=std::ffi::OsString::from_wide(&[92,92,63,92,67,58,92,0xd800,47,0xdfff]);
    assert_eq!(windows_path(Path::new(&verbatim)),verbatim);
}

#[test]#[cfg(windows)]
fn atomic_backup_commit_accepts_mixed_separator_and_long_selected_paths() {
    let root=TestRoot::new();
    let folder=root.0.join("资料 folder/mixed").join("long-directory-".repeat(15));
    fs::create_dir_all(&folder).unwrap();assert!(folder.as_os_str().len()>260);
    let service=FileService::new(root.0.join("cache/native-backup-transfer")).unwrap();
    let target=folder.join("synthetic.zip");let bytes=b"synthetic atomic backup";
    let selected=service.start_write(target.clone().into(),"synthetic.zip".into()).unwrap();
    service.write(&selected.id,0,bytes).unwrap();complete(&service,&selected,&target,bytes);
    assert_eq!(fs::read(&target).unwrap(),bytes);
    assert_eq!(service.start_write(target.clone().into(),"synthetic.zip".into()).unwrap_err().code,"exists");
    assert_eq!(fs::read(&target).unwrap(),bytes);
    let raced=folder.join("raced.zip");let selected=service.start_write(raced.clone().into(),"raced.zip".into()).unwrap();
    service.write(&selected.id,0,bytes).unwrap();let (mut writer,_)=service.take_writer(&selected.id,bytes.len()as u64).unwrap();writer.scratch.file.take();
    fs::write(&raced,b"another writer's original").unwrap();
    assert_eq!(commit_new(&writer.scratch.path,&raced).unwrap_err().code,"commit_failed");
    assert_eq!(fs::read(&raced).unwrap(),b"another writer's original");
}

#[test]
fn diagnostics_serialize_only_fixed_stages_and_numeric_os_codes() {
    let failure=fs_error("directory_open",std::io::Error::from_raw_os_error(5));
    let value=serde_json::to_value(&failure).unwrap();
    assert_eq!(value["code"],"file_io");assert_eq!(value["operation"],"directory_open");assert_eq!(value["osCode"],5);
    let private=fs_error("scratch_write",std::io::Error::new(std::io::ErrorKind::Other,"C:\\private\\book.txt secret file bytes"));
    let serialized=serde_json::to_string(&private).unwrap();
    assert!(!serialized.contains("private"));assert!(!serialized.contains("secret"));assert!(!serialized.contains("osCode"));
    let missing=fs_context(error("not_found","missing"),"marker_open",std::io::Error::from_raw_os_error(2));
    assert_eq!(missing.code,"not_found");assert_eq!(missing.operation,Some("marker_open"));assert_eq!(missing.os_code,Some(2));
    let plain=serde_json::to_value(error("invalid_entry","invalid")).unwrap();
    assert!(plain.get("operation").is_none());assert!(plain.get("osCode").is_none());
    let state=state_error(std::sync::PoisonError::new(()));assert_eq!(state.operation,Some("service_state"));assert_eq!(state.os_code,None);
}

struct TestRoot(PathBuf);
impl TestRoot {fn new() -> Self {let path = std::env::temp_dir().join(format!("transight-file-tests-{}", Uuid::new_v4()));fs::create_dir(&path).unwrap();Self(path)}}
impl Drop for TestRoot {fn drop(&mut self) {let _ = fs::remove_dir_all(&self.0);}}
fn service(root: &TestRoot) -> FileService {FileService::new(root.0.join("private")).unwrap()}
fn complete(state: &FileService, selected: &Selection, target: &Path, bytes: &[u8]) -> (u64, String) {
    let (mut writer, expected) = state.take_writer(&selected.id, bytes.len() as u64).unwrap();
    let source = writer.scratch.path.clone();writer.scratch.file.take();
    commit_new(&source, target).unwrap();
    let actual = fingerprint(&mut File::open(target).unwrap()).unwrap();
    assert_eq!(actual, (bytes.len() as u64, expected));actual
}
#[test]
fn real_file_chunked_commit_and_fingerprint() {
    let root = TestRoot::new();let service = service(&root);let target = root.0.join("roundtrip.zip");
    let selected = service.start_write(target.clone().into(), "roundtrip.zip".into()).unwrap();
    let bytes: Vec<u8> = (0..CHUNK * 3 + 71).map(|n| (n % 251) as u8).collect();
    let mut offset = 0;
    for chunk in bytes.chunks(CHUNK) {offset = service.write(&selected.id, offset, chunk).unwrap();}
    assert!(!target.exists());
    let saved = complete(&service, &selected, &target, &bytes);
    assert_eq!(fs::read(target).unwrap(), bytes);
    assert_eq!(saved.1, format!("{:x}", Sha256::digest(&bytes)));
}
#[test]
fn existing_target_and_commit_race_preserve_old_bytes() {
    let root = TestRoot::new();let service = service(&root);let target = root.0.join("old.zip");
    fs::write(&target, b"previous backup").unwrap();
    assert_eq!(service.start_write(target.clone().into(), "old.zip".into()).unwrap_err().code, "exists");
    fs::remove_file(&target).unwrap();
    let selected = service.start_write(target.clone().into(), "old.zip".into()).unwrap();service.write(&selected.id, 0, b"new backup").unwrap();
    let (mut writer, _) = service.take_writer(&selected.id, 10).unwrap();writer.scratch.file.take();
    fs::write(&target, b"another process's backup").unwrap();
    assert_eq!(commit_new(&writer.scratch.path, &target).unwrap_err().code, "commit_failed");
    assert_eq!(fs::read(&target).unwrap(), b"another process's backup");
    let scratch = writer.scratch.path.clone();drop(writer);assert!(!scratch.exists());
}
#[test]
fn invalid_offsets_oversized_chunks_incomplete_finish_and_cancel_do_not_publish() {
    let root = TestRoot::new();let service = service(&root);let target = root.0.join("cancelled.zip");
    let selected = service.start_write(target.clone().into(), "cancelled.zip".into()).unwrap();
    let scratch = service.writers.lock().unwrap().get(&selected.id).unwrap().scratch.path.clone();
    assert_eq!(service.write(&selected.id, 1, b"x").unwrap_err().code, "invalid_offset");
    assert_eq!(service.write(&selected.id, 0, &vec![0; CHUNK + 1]).unwrap_err().code, "invalid_chunk");
    service.write(&selected.id, 0, b"partial").unwrap();
    assert!(service.take_writer(&selected.id, 999).is_err());assert!(!target.exists());assert!(!scratch.exists());
    let selected = service.start_write(target.clone().into(), "cancelled.zip".into()).unwrap();
    let scratch = service.writers.lock().unwrap().get(&selected.id).unwrap().scratch.path.clone();
    service.writers.lock().unwrap().remove(&selected.id);assert!(!scratch.exists());assert!(!target.exists());
    assert_eq!(service.write(&selected.id, 0, b"x").unwrap_err().code, "unknown_handle");
}
#[test]
fn corrupted_staging_file_never_commits() {
    let root = TestRoot::new();let service = service(&root);let target = root.0.join("corrupt.zip");
    let selected = service.start_write(target.clone().into(), "corrupt.zip".into()).unwrap();
    service.write(&selected.id, 0, b"correct").unwrap();
    {let mut writers = service.writers.lock().unwrap();let file = writers.get_mut(&selected.id).unwrap().scratch.file().unwrap();file.seek(SeekFrom::Start(0)).unwrap();file.write_all(b"changed").unwrap();}
    assert_eq!(service.take_writer(&selected.id, 7).err().unwrap().code, "verification");assert!(!target.exists());
}
#[test]
fn filename_and_session_limits_are_bounded() {
    for name in ["../archive.zip", "x\\y.zip", "bad.exe", ".zip", "x\0.zip", "../notes.md", ".md"] {
        assert_eq!(save_extension(name), None);
    }
    assert_eq!(save_extension("Transight-20261103.zip"), Some("zip"));
    assert_eq!(save_extension("论文阅读笔记.md"), Some("md"));
    assert!(verify_save_extension("Selected (2).MD", "md").is_ok());
    assert_eq!(verify_save_extension("selected.zip", "md").unwrap_err().code, "invalid_name");
    assert_eq!(verify_save_extension("selected.md", "zip").unwrap_err().code, "invalid_name");
    let root = TestRoot::new();let service = service(&root);
    service.start_write(root.0.join("one.zip").into(), "one.zip".into()).unwrap();
    service.start_write(root.0.join("two.zip").into(), "two.zip".into()).unwrap();
    assert_eq!(service.start_write(root.0.join("three.zip").into(), "three.zip".into()).unwrap_err().code, "busy");
}
#[test]
fn selected_import_is_snapshot_with_bounded_reads_and_release_cleanup() {
    let root = TestRoot::new();let service = service(&root);let source = root.0.join("selected.zip");
    let original = b"synthetic ZIP bytes chosen by the user";fs::write(&source, original).unwrap();
    let (reader, digest) = service.snapshot_source(&mut File::open(&source).unwrap()).unwrap();
    let scratch = reader.scratch.path.clone();service.readers.lock().unwrap().insert("opaque-test-id".into(), reader);
    fs::write(source, b"changed externally after file selection").unwrap();
    assert_eq!(service.read("opaque-test-id", 0, original.len()).unwrap(), original);
    assert_eq!(digest, format!("{:x}", Sha256::digest(original)));
    assert_eq!(service.read("opaque-test-id", u64::MAX, 1).unwrap_err().code, "invalid_range");
    assert_eq!(service.read("opaque-test-id", 0, CHUNK + 1).unwrap_err().code, "invalid_chunk");
    service.readers.lock().unwrap().remove("opaque-test-id");assert!(!scratch.exists());
    assert_eq!(service.read("opaque-test-id", 0, 1).unwrap_err().code, "unknown_handle");
    assert_eq!(fs::read_dir(&service.cache).unwrap().filter(|item|item.as_ref().unwrap().file_name()!="native-profile.lock").count(), 0);
}
