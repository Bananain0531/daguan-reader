use super::*;
struct Root(PathBuf);
impl Root {
    fn temporary()->Self{Self::under(&std::env::temp_dir())}
    fn under(parent:&Path)->Self{let p=parent.join(format!("transight-folder-synthetic-{}",Uuid::new_v4()));fs::create_dir(&p).unwrap();Self(p)}
    fn new()->Self{
        let Some(parent)=std::env::var_os("TRANSIGHT_SYNTHETIC_TEST_PARENT") else{return Self::temporary()};
        let parent=PathBuf::from(parent);
        assert!(parent.is_absolute()&&parent.is_dir());
        assert!(parent.file_name().and_then(|s|s.to_str()).and_then(|s|s.strip_prefix("Transight-permission-test-")).is_some_and(uuid));
        reject_links(&parent).unwrap();Self::under(&parent)
    }
}
impl Drop for Root {fn drop(&mut self){let _=fs::remove_dir_all(&self.0);}}
fn setup()->(Root,FileService,Entry){let root=Root::new();let state=FileService::new(root.0.join("private-cache")).unwrap();let selected=root.0.join("selected");fs::create_dir(&selected).unwrap();fs::write(selected.join("unrelated.txt"),b"preserve me").unwrap();let parent=state.folders.select(selected).unwrap();(root,state,parent)}
fn new_library(state:&FileService,parent:&Entry)->(Entry,String){let uuid=Uuid::new_v4().to_string();let entry=state.folders.child(&parent.id,&format!("Transight-{uuid}"),"directory",true).unwrap();let meta=state.folders.child(&entry.id,".transight","directory",true).unwrap();state.folders.child(&meta.id,"records","directory",true).unwrap();state.folders.child(&meta.id,"files","directory",true).unwrap();(entry,format!("folder-{uuid}"))}
fn write(state:&FileService,entry:&Entry,bytes:&[u8])->Result<SavedFile>{let writer=state.folders.begin_write(&entry.id)?;let mut offset=0;for chunk in bytes.chunks(CHUNK){offset=state.folders.write(&writer.id,offset,chunk)?;}state.folders.finish(&writer.id,bytes.len()as u64,&format!("{:x}",Sha256::digest(bytes)))}
fn publish(state:&FileService,library:&Entry,id:&str){let marker=state.folders.child(&library.id,"transight-library.json","file",true).unwrap();write(state,&marker,serde_json::to_string(&serde_json::json!({"format":"transight-open-library","version":1,"id":id})).unwrap().as_bytes()).unwrap();state.folders.remember(&library.id,id).unwrap();}
#[test]#[cfg(windows)]
fn setup_runtime_cache_with_forward_slash_persists_and_reopens_grants() {
    let root=Root::new();let cache_root=Root::temporary();
    // This is the exact join used by application setup, not a simplified cache
    // directory. PathBuf retains this slash until a raw Win32 API sees it.
    let cache=cache_root.0.join("cache/native-backup-transfer");
    assert!(cache.as_os_str().to_string_lossy().contains("cache/native-backup-transfer"));
    let state=FileService::new(cache.clone()).unwrap();
    let selected=root.0.join("资料 folder");fs::create_dir(&selected).unwrap();
    fs::write(selected.join("unrelated.txt"),b"preserved").unwrap();
    let parent=state.folders.select(selected.clone()).unwrap();
    let (library,id)=new_library(&state,&parent);
    let marker=state.folders.child(&library.id,"transight-library.json","file",true).unwrap();
    write(&state,&marker,serde_json::to_string(&serde_json::json!({"format":"transight-open-library","version":1,"id":id})).unwrap().as_bytes()).unwrap();
    state.folders.remember(&library.id,&id).unwrap();
    state.folders.remember(&library.id,&id).unwrap();
    assert!(cache.join("folder-grants-v1.json").is_file());
    drop(state);let state=FileService::new(cache).unwrap();
    assert_eq!(state.folders.restore(&id).unwrap().unwrap().name,library.name);
    assert_eq!(fs::read(selected.join("unrelated.txt")).unwrap(),b"preserved");
}
#[test]fn new_library_preserves_selected_directory_and_unknown_paths_are_denied(){let(root,state,parent)=setup();for name in ["../outside","x/y","x\\y","C:escape",".","..","unrelated.txt"]{assert!(state.folders.child(&parent.id,name,"file",true).is_err());}assert!(state.folders.child(&parent.id,"transight-library.json","file",true).is_err());let(lib,_)=new_library(&state,&parent);assert_ne!(lib.name,"selected");assert_eq!(fs::read(root.0.join("selected/unrelated.txt")).unwrap(),b"preserve me");assert!(state.folders.cap("renderer-forged-token").is_err());}
#[test]fn append_only_atomic_commit_exact_replay_and_conflict_preserve_original(){let(_root,state,parent)=setup();let(lib,_)=new_library(&state,&parent);let meta=state.folders.child(&lib.id,".transight","directory",false).unwrap();let records=state.folders.child(&meta.id,"records","directory",false).unwrap();let bucket=state.folders.child(&records.id,&"a".repeat(64),"directory",true).unwrap();let key=state.folders.child(&bucket.id,"key.json","file",true).unwrap();write(&state,&key,b"\"synthetic:record\"").unwrap();write(&state,&key,b"\"synthetic:record\"").unwrap();assert_eq!(write(&state,&key,b"different").unwrap_err().code,"conflict");let cap=state.folders.cap(&key.id).unwrap();assert_eq!(fs::read(cap.path).unwrap(),b"\"synthetic:record\"");let data=state.folders.child(&bucket.id,&format!("v-{}.json",Uuid::new_v4()),"file",true).unwrap();let writer=state.folders.begin_write(&data.id).unwrap();assert_eq!(state.folders.write(&writer.id,1,b"x").unwrap_err().code,"invalid_offset");state.folders.write(&writer.id,0,b"not committed").unwrap();assert!(!state.folders.cap(&data.id).unwrap().path.exists());state.folders.writes.lock().unwrap().remove(&writer.id);assert!(!state.folders.cap(&data.id).unwrap().path.exists());}
#[test]fn persistent_grant_reopens_same_marker_and_identity_only(){let(root,state,parent)=setup();let(lib,id)=new_library(&state,&parent);publish(&state,&lib,&id);let folder=state.folders.cap(&lib.id).unwrap().path;drop(state);let state=FileService::new(root.0.join("private-cache")).unwrap();let reopened=state.folders.restore(&id).unwrap().unwrap();assert_eq!(reopened.name,lib.name);drop(state);let old=root.0.join("old-location");fs::rename(&folder,&old).unwrap();fs::create_dir(&folder).unwrap();fs::copy(old.join("transight-library.json"),folder.join("transight-library.json")).unwrap();let state=FileService::new(root.0.join("private-cache")).unwrap();assert_eq!(state.folders.restore(&id).unwrap_err().code,"library_identity_changed");assert_eq!(fs::read(root.0.join("selected/unrelated.txt")).unwrap(),b"preserve me");}
#[test]fn recursive_cleanup_only_unpublished_session_owned_staging(){let(_root,state,parent)=setup();let(first,id)=new_library(&state,&parent);publish(&state,&first,&id);assert_eq!(state.folders.remove(&parent.id,&first.name,true).unwrap_err().code,"protected_library");let(second,_)=new_library(&state,&parent);let path=state.folders.cap(&second.id).unwrap().path;state.folders.remove(&parent.id,&second.name,true).unwrap();assert!(!path.exists());assert_eq!(state.folders.cap(&second.id).unwrap_err().code,"unknown_handle");assert!(state.folders.remove(&parent.id,"unrelated.txt",false).is_err());}
#[test]fn incomplete_corrupt_write_never_publishes(){let(_root,state,parent)=setup();let(lib,_)=new_library(&state,&parent);let marker=state.folders.child(&lib.id,"transight-library.json","file",true).unwrap();let writer=state.folders.begin_write(&marker.id).unwrap();state.folders.write(&writer.id,0,b"synthetic").unwrap();assert_eq!(state.folders.finish(&writer.id,9,&"0".repeat(64)).unwrap_err().code,"verification");assert!(!state.folders.cap(&marker.id).unwrap().path.exists());}
#[test]fn published_records_and_preexisting_files_cannot_be_deleted_through_ipc(){let(_root,state,parent)=setup();let(lib,_)=new_library(&state,&parent);let meta=state.folders.child(&lib.id,".transight","directory",false).unwrap();let records=state.folders.child(&meta.id,"records","directory",false).unwrap();let bucket=state.folders.child(&records.id,&"b".repeat(64),"directory",true).unwrap();let id=Uuid::new_v4();let value_name=format!("v-{id}.json");let value=state.folders.child(&bucket.id,&value_name,"file",true).unwrap();write(&state,&value,b"synthetic bytes").unwrap();let commit_name=format!("r-{id}.json");let commit=state.folders.child(&bucket.id,&commit_name,"file",true).unwrap();write(&state,&commit,b"synthetic publication").unwrap();assert_eq!(state.folders.remove(&bucket.id,&value_name,false).unwrap_err().code,"protected_record");assert_eq!(state.folders.remove(&bucket.id,&commit_name,false).unwrap_err().code,"protected_record");assert_eq!(fs::read(state.folders.cap(&value.id).unwrap().path).unwrap(),b"synthetic bytes");}
#[test]#[cfg(windows)]fn same_library_is_exclusively_locked_across_service_instances_and_recovers_after_close(){let(root,state,parent)=setup();let(lib,id)=new_library(&state,&parent);publish(&state,&lib,&id);let second_cache=root.0.join("second-profile");fs::create_dir(&second_cache).unwrap();fs::copy(root.0.join("private-cache/folder-grants-v1.json"),second_cache.join("folder-grants-v1.json")).unwrap();let second=FileService::new(second_cache).unwrap();assert_eq!(second.folders.restore(&id).unwrap_err().code,"library_busy");drop(state);assert!(second.folders.restore(&id).unwrap().is_some());}
#[test]#[cfg(windows)]fn junctions_are_rejected_without_modifying_external_directory(){let(root,state,parent)=setup();let(lib,_)=new_library(&state,&parent);let meta=state.folders.child(&lib.id,".transight","directory",false).unwrap();let files=state.folders.child(&meta.id,"files","directory",false).unwrap();let outside=root.0.join("outside");fs::create_dir(&outside).unwrap();fs::write(outside.join("keep.txt"),b"external original").unwrap();let link=state.folders.cap(&files.id).unwrap().path.join(format!("{}.txt",Uuid::new_v4()));let status=std::process::Command::new("cmd.exe").args(["/c","mklink","/J"]).arg(&link).arg(&outside).output().unwrap();assert!(status.status.success(),"{}",String::from_utf8_lossy(&status.stderr));assert!(state.folders.list(&files.id).is_err());assert_eq!(fs::read(outside.join("keep.txt")).unwrap(),b"external original");fs::remove_dir(&link).unwrap();}
#[test]#[cfg(windows)]fn profile_lock_prevents_two_instances_even_for_different_libraries(){let(root,state,_parent)=setup();assert_eq!(FileService::new(root.0.join("private-cache")).err().unwrap().code,"profile_busy");drop(state);assert!(FileService::new(root.0.join("private-cache")).is_ok());}
#[test]#[cfg(windows)]fn replaced_staging_identity_is_never_recursively_cleaned(){let(root,state,parent)=setup();let(lib,_)=new_library(&state,&parent);let original=state.folders.cap(&lib.id).unwrap().path;state.folders.locks.lock().unwrap().clear();fs::rename(&original,root.0.join("original-stage-moved")).unwrap();fs::create_dir(&original).unwrap();fs::write(original.join("user-file.txt"),b"replacement untouched").unwrap();assert_eq!(state.folders.remove(&parent.id,&lib.name,true).unwrap_err().code,"library_identity_changed");assert_eq!(fs::read(original.join("user-file.txt")).unwrap(),b"replacement untouched");}

// Restrict only a newly-created synthetic ancestor, never an existing user
// directory. The child remains readable/writable, as with a traversable parent
// that a normal Windows user cannot enumerate.
#[cfg(windows)]
struct SyntheticAcl {path: PathBuf, original: String}
#[cfg(windows)]
impl SyntheticAcl {
    fn run(path: &Path, original: Option<&str>) -> std::process::Output {
        const SCRIPT: &str = r#"$ErrorActionPreference='Stop'; $p=$env:TRANSIGHT_SYNTHETIC_ACL_PATH; $acl=[IO.Directory]::GetAccessControl($p); $sections=[Security.AccessControl.AccessControlSections]::Access; if($env:TRANSIGHT_SYNTHETIC_ACL_ORIGINAL) { $acl.SetSecurityDescriptorSddlForm($env:TRANSIGHT_SYNTHETIC_ACL_ORIGINAL,$sections); [IO.Directory]::SetAccessControl($p,$acl) } else { $original=$acl.GetSecurityDescriptorSddlForm($sections); $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User; $rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::ListDirectory,[Security.AccessControl.InheritanceFlags]::None,[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Deny); $acl.AddAccessRule($rule); [IO.Directory]::SetAccessControl($p,$acl); [Console]::Write($original) }"#;
        let mut command=std::process::Command::new("powershell.exe");
        command.args(["-NoProfile","-NonInteractive","-Command",SCRIPT]).env("TRANSIGHT_SYNTHETIC_ACL_PATH",path);
        if let Some(sddl)=original {command.env("TRANSIGHT_SYNTHETIC_ACL_ORIGINAL",sddl);} else {command.env_remove("TRANSIGHT_SYNTHETIC_ACL_ORIGINAL");}
        command.output().unwrap()
    }
    fn restrict(path: &Path, owned_root: &Path) -> Self {
        assert!(path.is_absolute() && path.starts_with(owned_root) && path!=owned_root);
        let output=Self::run(path,None);
        assert!(output.status.success(),"synthetic ACL setup: {}",String::from_utf8_lossy(&output.stderr));
        let original=String::from_utf8(output.stdout).unwrap();assert!(!original.is_empty());
        Self{path:path.to_owned(),original}
    }
}
#[cfg(windows)]
impl Drop for SyntheticAcl {
    fn drop(&mut self) {let output=Self::run(&self.path,Some(&self.original));assert!(output.status.success(),"synthetic ACL restore: {}",String::from_utf8_lossy(&output.stderr));}
}

#[test]#[cfg(windows)]
fn picker_path_under_non_listable_ancestor_can_create_and_reopen_library() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_BACKUP_SEMANTICS;
    let root=Root::new();let state=FileService::new(root.0.join("private-cache")).unwrap();
    let ancestor=root.0.join("traversable-parent");let selected=ancestor.join("资料 folder");fs::create_dir_all(&selected).unwrap();
    let _acl=SyntheticAcl::restrict(&ancestor,&root.0);
    // Demonstrate the old GENERIC_READ directory open fails, while access to
    // the selected child and its ordinary files is otherwise permitted.
    let old=OpenOptions::new().read(true).custom_flags(FILE_FLAG_BACKUP_SEMANTICS).open(&ancestor).unwrap_err();
    assert_eq!(old.raw_os_error(),Some(5));
    fs::write(selected.join("unrelated.txt"),b"preserve me").unwrap();
    assert_eq!(fs::read(selected.join("unrelated.txt")).unwrap(),b"preserve me");
    let picked:FilePath=selected.clone().into();
    let parent=state.folders.select(picked.as_path().unwrap().to_path_buf()).unwrap();
    let (library,id)=new_library(&state,&parent);publish(&state,&library,&id);
    let original_identity=identity(&selected).unwrap();
    let extended=fs::canonicalize(&selected).unwrap();
    assert_eq!(identity(&extended).unwrap(),original_identity);
    assert!(state.folders.select(extended).is_ok());
    drop(state);let reopened=FileService::new(root.0.join("private-cache")).unwrap();
    assert_eq!(reopened.folders.restore(&id).unwrap().unwrap().name,library.name);
    assert_eq!(fs::read(selected.join("unrelated.txt")).unwrap(),b"preserve me");
}

#[test]#[cfg(windows)]
fn directory_pins_require_delete_sharing_until_all_handles_close() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_BACKUP_SEMANTICS,FILE_SHARE_READ,FILE_SHARE_WRITE,FILE_SHARE_DELETE};
    fn delete_handle(path:&Path)->std::io::Result<File> {
        OpenOptions::new().access_mode(0x00010000 /* DELETE */)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
            .share_mode(FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE).open(path)
    }
    let root=Root::new();let directory=root.0.join("pinned-directory");fs::create_dir(&directory).unwrap();
    drop(delete_handle(&directory).expect("unlocked directory allows DELETE access"));
    let pins=pin_chain(&directory).unwrap();
    assert_eq!(delete_handle(&directory).unwrap_err().raw_os_error(),Some(32));
    assert!(!identity(&directory).unwrap().is_empty());
    drop(pins);
    drop(delete_handle(&directory).expect("closing pins restores DELETE access"));
}

#[test]#[cfg(windows)]
fn real_windows_picked_path_sequence_creates_reopens_checks_and_remembers_library() {
    for extended in [false,true] {
        let root=Root::new();let cache_root=Root::temporary();let cache=cache_root.0.join("private-cache");let state=FileService::new(cache.clone()).unwrap();
        let ordinary=root.0.join("资料 folder");fs::create_dir(&ordinary).unwrap();
        fs::write(ordinary.join("unrelated.txt"),b"untouched").unwrap();
        let path=if extended{fs::canonicalize(&ordinary).unwrap()}else{ordinary.clone()};
        let picked:FilePath=path.into();let parent=state.folders.select(picked.as_path().unwrap().to_path_buf()).unwrap();
        assert_eq!(state.folders.child(&parent.id,"transight-library.json","file",false).unwrap_err().code,"not_found");
        let (library,id)=new_library(&state,&parent);publish(&state,&library,&id);
        let library_path=state.folders.cap(&library.id).unwrap().path;drop(state);
        let state=FileService::new(cache).unwrap();
        let picked:FilePath=library_path.into();let library=state.folders.select(picked.as_path().unwrap().to_path_buf()).unwrap();
        let marker_file=state.folders.child(&library.id,"transight-library.json","file",false).unwrap();
        let mut marker_source=read_regular(&state.folders.cap(&marker_file.id).unwrap().path).unwrap();
        let (snapshot,_)=state.snapshot_source(&mut marker_source).unwrap();assert!(snapshot.bytes>0);drop(snapshot);drop(marker_source);
        // Existing-library frontend order: verifyFolderWrite, mount, remember.
        let meta=state.folders.child(&library.id,".transight","directory",false).unwrap();
        let name=format!("access-check-{}",Uuid::new_v4());let file=state.folders.child(&meta.id,&name,"file",true).unwrap();
        write(&state,&file,b"transight").unwrap();
        let mut source=read_regular(&state.folders.cap(&file.id).unwrap().path).unwrap();
        let (snapshot,sha)=state.snapshot_source(&mut source).unwrap();drop(source);
        assert_eq!(sha,format!("{:x}",Sha256::digest(b"transight")));
        state.readers.lock().unwrap().insert("synthetic-reader".into(),snapshot);
        assert_eq!(state.read("synthetic-reader",0,9).unwrap(),b"transight");state.readers.lock().unwrap().remove("synthetic-reader");
        state.folders.remove(&meta.id,&name,false).unwrap();
        state.folders.child(&meta.id,"records","directory",false).unwrap();state.folders.child(&meta.id,"files","directory",false).unwrap();
        state.folders.list(&meta.id).unwrap();
        state.folders.remember(&library.id,&id).unwrap();state.folders.remember(&library.id,&id).unwrap();
        assert!(state.folders.restore(&id).unwrap().is_some());
        assert_eq!(fs::read(ordinary.join("unrelated.txt")).unwrap(),b"untouched");
    }
}

#[test]
fn directory_dialog_keeps_current_library_writes_available_and_releases_slot() {
    let (_root, state, parent) = setup();
    let (library, _) = new_library(&state, &parent);
    let marker = state.folders.child(&library.id, "transight-library.json", "file", true).unwrap();
    let reservation = FolderDialogReservation::claim(&state.dialog).unwrap();
    assert_eq!(FolderDialogReservation::claim(&state.dialog).err().unwrap().code, "busy");
    // A pending system directory dialog must not retain either mutex. Saving
    // an AI batch/current progress can complete before the user closes it.
    let _operation = state.folders.operations.try_lock().expect("directory dialog blocked saving");
    let saved = write(&state, &marker, b"synthetic result saved during directory choice").unwrap();
    assert_eq!(saved.bytes, 46);
    drop(_operation);
    drop(reservation);
    assert!(!*state.dialog.lock().unwrap());
    assert!(FolderDialogReservation::claim(&state.dialog).is_ok());
}

#[test]
fn directory_lock_contention_yields_the_command_instead_of_blocking_the_caller() {
    use std::{future::Future, task::{Context, Poll, Waker}, time::{Duration, Instant}};
    let (_root, state, _parent) = setup();
    let state = std::sync::Arc::new(state);
    let guard = state.folders.operations.lock().unwrap();
    let worker = state.clone();
    let mut request = Box::pin(blocking(move || {
        let _operation = worker.folders.operations.lock().map_err(state_error)?;
        Ok(42)
    }));
    let started = Instant::now();
    let mut context = Context::from_waker(Waker::noop());
    assert!(matches!(request.as_mut().poll(&mut context), Poll::Pending));
    assert!(started.elapsed() < Duration::from_secs(1), "lock wait blocked command polling");
    drop(guard);
    assert_eq!(tauri::async_runtime::block_on(request).unwrap(), 42);
}

#[test]
fn displayed_location_requires_a_persisted_matching_library_grant() {
    let (_root, state, parent) = setup();
    let (library, id) = new_library(&state, &parent);
    assert_eq!(state.folders.location(&id).unwrap_err().code, "unknown_library");
    assert_eq!(state.folders.location("../renderer/path").unwrap_err().code, "invalid_entry");
    publish(&state, &library, &id);
    assert_eq!(PathBuf::from(state.folders.location(&id).unwrap()), state.folders.cap(&library.id).unwrap().path);
}
#[test]
fn app_private_library_uses_same_checked_format_and_survives_service_restart() {
    let root=Root::new();let app_data=root.0.join("app-private");fs::create_dir(&app_data).unwrap();
    let cache=app_data.join("transfer-cache");let state=FileService::new(cache.clone()).unwrap();
    assert!(!app_data.join("libraries").exists(),"startup must not create a library before consent");
    let parent=state.folders.private_parent(&app_data).unwrap();
    assert_eq!(state.folders.cap(&parent.id).unwrap().path,fs::canonicalize(&app_data).unwrap().join("libraries"));
    let (library,id)=new_library(&state,&parent);
    let meta=state.folders.child(&library.id,".transight","directory",false).unwrap();
    let files=state.folders.child(&meta.id,"files","directory",false).unwrap();
    let payload=state.folders.child(&files.id,&format!("{}.txt",Uuid::new_v4()),"file",true).unwrap();
    write(&state,&payload,b"synthetic offline book, notes and highlights").unwrap();
    let payload_path=state.folders.cap(&payload.id).unwrap().path;
    publish(&state,&library,&id);
    let (second, second_id) = new_library(&state, &parent);
    let marker = state.folders.child(&second.id, "transight-library.json", "file", true).unwrap();
    write(&state, &marker, &serde_json::to_vec(&serde_json::json!({
        "format": "transight-open-library", "version": 1, "id": second_id, "name": "合成资料库"
    })).unwrap()).unwrap();
    state.folders.remember(&second.id, &second_id).unwrap();
    let (_staged, staged_id) = new_library(&state, &parent);
    let unrelated = root.0.join("unrelated");
    fs::create_dir(&unrelated).unwrap();
    let (other, other_id) = new_library(&state, &state.folders.select(unrelated).unwrap());
    publish(&state, &other, &other_id);
    drop(state);
    let state=FileService::new(cache).unwrap();let reopened=state.folders.restore(&id).unwrap().unwrap();
    let ids = state.folders.private_ids(&app_data).unwrap();
    assert_eq!(ids.len(), 2);
    assert!(ids.contains(&id) && ids.contains(&second_id));
    assert!(!ids.contains(&staged_id) && !ids.contains(&other_id));
    assert_eq!(reopened.name,library.name);
    assert_eq!(fs::read(payload_path).unwrap(),b"synthetic offline book, notes and highlights");
    assert_eq!(fs::read_dir(app_data.join("libraries")).unwrap().count(),3);
    assert!(state.folders.child(&reopened.id,"..","directory",false).is_err());
}

#[test]
#[cfg(windows)]
fn trusted_runtime_alias_is_resolved_before_child_paths_are_checked() {
    fn junction(link:&Path,target:&Path) {
        let result=std::process::Command::new("cmd.exe").args(["/c","mklink","/J"]).arg(link).arg(target).output().unwrap();
        assert!(result.status.success(),"{}",String::from_utf8_lossy(&result.stderr));
    }
    let root=Root::new();let actual=root.0.join("private-app");fs::create_dir(&actual).unwrap();
    let alias=root.0.join("os-managed-alias");junction(&alias,&actual);
    // This is the old order: rejecting the full unresolved cache aborts startup.
    let unresolved=alias.join("cache/native-backup-transfer");
    assert_eq!(FileService::new(unresolved).err().unwrap().code,"linked_path");
    // Only the OS-owned root is resolved. Child paths keep the normal checks.
    let trusted=fs::canonicalize(&alias).unwrap();
    let service=FileService::new(trusted.join("cache/native-backup-transfer")).unwrap();drop(service);
    let outside=root.0.join("untouched");fs::create_dir(&outside).unwrap();fs::write(outside.join("keep.txt"),b"preserve").unwrap();
    let redirect=trusted.join("redirected-cache");junction(&redirect,&outside);
    assert_eq!(FileService::new(redirect.join("transfer")).err().unwrap().code,"linked_path");
    assert_eq!(fs::read_dir(&outside).unwrap().count(),1);
    assert_eq!(fs::read(outside.join("keep.txt")).unwrap(),b"preserve");
    fs::remove_dir(redirect).unwrap();fs::remove_dir(alias).unwrap();
}

// Seed the existing, immutable on-disk format directly, like a library created
// by an older application. These fixtures never select an existing user folder.
fn indexed_fixture(root:&Path, key:&str, parent:Option<&str>, batch:Option<&str>, value:Option<&str>) -> String {
    let dir=root.join(format!("{:x}",Sha256::digest(key.as_bytes())));
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("key.json"),serde_json::to_vec(key).unwrap()).unwrap();
    let id=Uuid::new_v4().to_string();
    if let Some(text)=value {
        fs::write(dir.join(format!("v-{id}.json")),serde_json::to_vec(&serde_json::json!({"type":"scalar","value":text})).unwrap()).unwrap();
    }
    let kind=if batch.is_some() {"p"} else {"r"};
    fs::write(dir.join(format!("{kind}-{id}.json")),serde_json::to_vec(&serde_json::json!({"id":id,"at":123,"parents":parent.into_iter().collect::<Vec<_>>(),"batch":batch,"deleted":value.is_none()})).unwrap()).unwrap();
    id
}

#[test]
fn catalog_visibility_tracks_batch_publication_deletion_restart_and_streaming_values() {
    let (root,state,parent)=setup();
    let (library,library_id)=new_library(&state,&parent);
    publish(&state,&library,&library_id);
    let meta=state.folders.child(&library.id,".transight","directory",false).unwrap();
    let records=state.folders.child(&meta.id,"records","directory",false).unwrap();
    let path=state.folders.cap(&records.id).unwrap().path;
    let prefix="chinese:state:";
    let key="chinese:state:synthetic";
    let initial=indexed_fixture(&path,key,None,None,Some("old"));
    let batch=Uuid::new_v4().to_string();
    let later=indexed_fixture(&path,key,Some(&initial),Some(&batch),Some("new"));
    let fetch=|s:&FolderService,id:&str|s.query_records(id,prefix,None,None,None,false).unwrap().unwrap();
    assert_eq!(fetch(&state.folders,&records.id)[0].revision,initial);
    indexed_fixture(&path,&format!("archive-commit:{batch}"),None,None,Some(&batch));
    let fresh=fetch(&state.folders,&records.id);
    assert_eq!(fresh[0].revision,later);
    assert!(fresh[0].value.as_ref().unwrap().contains("new"));
    assert!(state.folders.query_records(&records.id,prefix,None,None,None,true).unwrap().unwrap()[0].value.is_none());
    assert!(state.folders.query_records(&meta.id,prefix,None,None,None,true).is_err());
    assert!(state.folders.query_records(&records.id,"",None,None,None,true).is_err());
    indexed_fixture(&path,key,Some(&later),None,None);
    assert!(fetch(&state.folders,&records.id).is_empty());
    let big=indexed_fixture(&path,"chinese:state:big",None,None,Some(&"a".repeat(3*1024*1024)));
    assert!(root.0.join("private-cache/reader-catalog-v1.sqlite").is_file());
    drop(state);
    let restored=FileService::new(root.0.join("private-cache")).unwrap();
    let r=restored.folders.restore(&library_id).unwrap().unwrap();
    let m=restored.folders.child(&r.id,".transight","directory",false).unwrap();
    let rec=restored.folders.child(&m.id,"records","directory",false).unwrap();
    let result=fetch(&restored.folders,&rec.id);
    assert_eq!(result.len(),1);assert_eq!(result[0].revision,big);assert!(result[0].value.is_none());
    indexed_fixture(&path,"chinese:state:new",None,None,Some("added after indexing"));
    assert_eq!(fetch(&restored.folders,&rec.id).len(),2);
    let page=restored.folders.query_records(&rec.id,prefix,None,Some("chinese:state:big"),Some(1),false).unwrap().unwrap();
    assert_eq!(page[0].key,"chinese:state:new");
}

#[test]
fn catalog_performance_compares_real_folder_calls_and_restart() {
    use std::time::Instant;
    let (root,state,parent)=setup();
    let (library,library_id)=new_library(&state,&parent);
    publish(&state,&library,&library_id);
    let meta=state.folders.child(&library.id,".transight","directory",false).unwrap();
    let records=state.folders.child(&meta.id,"records","directory",false).unwrap();
    let path=state.folders.cap(&records.id).unwrap().path;
    let prefix="english:entry:";
    for n in 0..144 {
        let key=if n<32 {format!("{prefix}{n:03}")} else {format!("preprocess:book:chunk:{n:03}")};
        let first=indexed_fixture(&path,&key,None,None,Some("synthetic source"));
        if n<32 {indexed_fixture(&path,&key,Some(&first),None,Some("new title"));}
    }
    // Lower bound for the old renderer path: real capability listings and
    // immutable source file reads, omitting WebView IPC and snapshot overhead.
    let t=Instant::now();
    let mut count=0;
    for dir in state.folders.list(&records.id).unwrap() {
        let k=state.folders.child(&dir.id,"key.json","file",false).unwrap();
        let name:String=serde_json::from_reader(read_regular(&state.folders.cap(&k.id).unwrap().path).unwrap()).unwrap();
        if name.starts_with(prefix) {let _=state.folders.list(&dir.id).unwrap();count+=1;}
    }
    assert_eq!(count,32);
    let old=t.elapsed();
    let recent=|s:&FolderService,id:&str|{let t=Instant::now();let result=s.query_records(id,prefix,None,None,None,false).unwrap().unwrap();assert_eq!(result.len(),32);t.elapsed()};
    let first=recent(&state.folders,&records.id);
    let mut warm:Vec<_>=(0..20).map(|_|recent(&state.folders,&records.id)).collect();warm.sort();
    drop(state);
    let restored=FileService::new(root.0.join("private-cache")).unwrap();
    let r=restored.folders.restore(&library_id).unwrap().unwrap();
    let m=restored.folders.child(&r.id,".transight","directory",false).unwrap();
    let rec=restored.folders.child(&m.id,"records","directory",false).unwrap();
    let restart=recent(&restored.folders,&rec.id);
    eprintln!("catalog benchmark: 144 keys, 32 matching books; legacy lower bound {old:?}, initial build {first:?}, reopened {restart:?}, warm p95 {:?}",warm[18]);
}

#[test]
fn catalog_can_rebuild_or_bypass_an_unavailable_private_database() {
    for damaged in [true,false] {
        let (root,state,parent)=setup();
        let (library,_)=new_library(&state,&parent);
        let meta=state.folders.child(&library.id,".transight","directory",false).unwrap();
        let records=state.folders.child(&meta.id,"records","directory",false).unwrap();
        let path=state.folders.cap(&records.id).unwrap().path;
        let cache=root.0.join("private-cache");
        let catalog=cache.join("reader-catalog-v1.sqlite");
        if damaged {fs::write(&catalog,b"not a valid SQLite database").unwrap();} else {fs::create_dir(&catalog).unwrap();}
        let rev=indexed_fixture(&path,"english:entry:sample",None,None,Some("untouched source"));
        let found=state.folders.query_records(&records.id,"english:entry:",None,None,None,false).unwrap().unwrap();
        assert_eq!(found[0].revision,rev);
        if damaged {
            assert!(fs::read(catalog).unwrap().starts_with(b"SQLite format 3"));
            assert!(fs::read_dir(cache).unwrap().flatten().any(|f|f.file_name().to_string_lossy().starts_with("reader-catalog-damaged-")));
        }
    }
}

#[test]
fn catalog_checks_pdf_payload_existence_in_order_without_decoding_files() {
    let (_root,state,parent)=setup();
    let (library,_)=new_library(&state,&parent);
    let meta=state.folders.child(&library.id,".transight","directory",false).unwrap();
    let records=state.folders.child(&meta.id,"records","directory",false).unwrap();
    let files=state.folders.child(&meta.id,"files","directory",false).unwrap();
    let root=state.folders.cap(&records.id).unwrap().path;
    let payload=state.folders.cap(&files.id).unwrap().path;
    let key="research:file:present";
    let name=format!("{}.pdf",Uuid::new_v4());
    let rev=indexed_fixture(&root,key,None,None,Some("present"));
    let dir=root.join(format!("{:x}",Sha256::digest(key.as_bytes())));
    fs::write(dir.join(format!("v-{rev}.json")),serde_json::to_vec(&serde_json::json!({"type":"blob","path":name,"size":32*1024*1024,"mime":"application/pdf"})).unwrap()).unwrap();
    let legacy="research:file:legacy";
    indexed_fixture(&root,legacy,None,None,Some("old pointer"));
    let keys:Vec<_>=[legacy,key,"research:file:unknown",key].into_iter().map(str::to_string).collect();
    assert_eq!(state.folders.has_research_files(&records.id,&files.id,&keys).unwrap(),vec![None,Some(false),Some(false),Some(false)]);
    File::create(payload.join(name)).unwrap().set_len(32*1024*1024).unwrap();
    assert_eq!(state.folders.has_research_files(&records.id,&files.id,&keys).unwrap(),vec![None,Some(true),Some(false),Some(true)]);
    assert!(state.folders.has_research_files(&records.id,&meta.id,&keys).is_err());
    assert!(state.folders.has_research_files(&records.id,&files.id,&["research:paper:forbidden".to_string()]).is_err());
}

#[test]
fn fast_record_head_and_commit_scale_across_hundreds_of_revisions_and_preserve_conflicts() {
    use std::time::Instant;
    let (root,state,parent)=setup();
    let (library,library_id)=new_library(&state,&parent);
    publish(&state,&library,&library_id);
    let meta=state.folders.child(&library.id,".transight","directory",false).unwrap();
    let records=state.folders.child(&meta.id,"records","directory",false).unwrap();
    let key="english:entry:long-history-book";
    assert!(state.folders.record_head(&records.id,key).unwrap().parents.is_empty());
    let mut parents:Vec<String>=Vec::new();
    for step in 0..200 {
        let id=Uuid::new_v4().to_string();
        let val=serde_json::to_string(&serde_json::json!({"type":"scalar","value":step})).unwrap();
        state.folders.commit_record(&records.id,key,&id,&parents,step as f64,false,None,Some(&val)).unwrap();
        parents=vec![id];
    }
    // Reopen service cold to measure first-mutate head resolution on a 200-commit bucket.
    drop(state);
    let reopened=FileService::new(root.0.join("private-cache")).unwrap();
    let r=reopened.folders.restore(&library_id).unwrap().unwrap();
    let m=reopened.folders.child(&r.id,".transight","directory",false).unwrap();
    let rec=reopened.folders.child(&m.id,"records","directory",false).unwrap();
    let started=Instant::now();
    let head=reopened.folders.record_head(&rec.id,key).unwrap();
    let next_id=Uuid::new_v4().to_string();
    let next_val=serde_json::to_string(&serde_json::json!({"type":"scalar","value":200})).unwrap();
    reopened.folders.commit_record(&rec.id,key,&next_id,&head.parents,200.0,false,None,Some(&next_val)).unwrap();
    let elapsed=started.elapsed();
    eprintln!("200-commit bucket cold head+commit took {elapsed:?}");
    assert_eq!(head.parents.len(),1);
    assert!(head.value.unwrap().contains("199"));
    // Verify multi-head conflict detection and tombstone deletion.
    let sibling=Uuid::new_v4().to_string();
    reopened.folders.commit_record(&rec.id,key,&sibling,&head.parents,201.0,false,None,Some(&next_val)).unwrap();
    let conflicted=reopened.folders.record_head(&rec.id,key).unwrap();
    assert_eq!(conflicted.parents.len(),2);
    assert!(conflicted.value.is_none());
    let resolved=Uuid::new_v4().to_string();
    reopened.folders.commit_record(&rec.id,key,&resolved,&conflicted.parents,202.0,true,None,None).unwrap();
    let deleted=reopened.folders.record_head(&rec.id,key).unwrap();
    assert_eq!(deleted.parents,vec![resolved]);
    assert!(deleted.deleted);
}
