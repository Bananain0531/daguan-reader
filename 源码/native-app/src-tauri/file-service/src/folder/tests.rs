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
fn publish(state:&FileService,library:&Entry,id:&str){let marker=state.folders.child(&library.id,"transight-library.json","file",true).unwrap();write(state,&marker,serde_json::to_string(&serde_json::json!({"format":"transight-library","version":1,"id":id})).unwrap().as_bytes()).unwrap();state.folders.remember(&library.id,id).unwrap();}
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
    write(&state,&marker,serde_json::to_string(&serde_json::json!({"format":"transight-library","version":1,"id":id})).unwrap().as_bytes()).unwrap();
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
