//! Derived catalog for the read path. The records directory, including pending
//! batch markers and tombstones, remains the authority. No migration is needed.
use super::*;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};

const RESPONSE_BUDGET: usize = 8 * 1024 * 1024;
const MAX_KEY_BYTES: usize = 32 * 1024;
fn valid_query_prefix(prefix: &str) -> bool {
    !prefix.is_empty() && prefix.len() <= MAX_KEY_BYTES && !prefix.contains('\0') && !prefix.starts_with("archive-commit:")
}

type BucketGraphCache = HashMap<String, (u64, u128, NamedPublication)>;

#[derive(Default)]
pub(super) struct RecordCatalog {
    initialized: bool,
    db: Option<Connection>,
    keys: HashMap<String, String>,
    graphs: HashMap<(String, String), BucketGraphCache>,
}

fn digest(value: &[u8]) -> String { format!("{:x}", Sha256::digest(value)) }

impl RecordCatalog {
    fn initialize(&mut self, cache: &Path) {
        if self.initialized { return; }
        self.initialized = true;
        let path = cache.join("reader-catalog-v1.sqlite");
        if reject_links(&path).is_err() { return; }
        let open = || -> rusqlite::Result<Connection> {
            let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NOFOLLOW;
            let db = Connection::open_with_flags(&path, flags)?;
            db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA journal_mode=MEMORY;
                CREATE TABLE IF NOT EXISTS bucket_keys(hash TEXT PRIMARY KEY, name TEXT NOT NULL) WITHOUT ROWID;
                CREATE TABLE IF NOT EXISTS publications(library TEXT, bucket TEXT, signature TEXT NOT NULL,
                    graph TEXT NOT NULL, PRIMARY KEY(library,bucket)) WITHOUT ROWID;")?;
            Ok(db)
        };
        let db = match open() {
            Ok(db) => db,
            Err(err) if matches!(err.sqlite_error_code(), Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase)) => {
                // Move only our disposable index aside. A read-only/full cache
                // still permits a complete query from the records directory.
                let quarantine = cache.join(format!("reader-catalog-damaged-{}.sqlite", Uuid::new_v4()));
                if fs::rename(&path,quarantine).is_err() { return; }
                let Ok(db)=open() else {return;}; db
            }
            Err(_) => return,
        };
        if let Ok(mut stmt) = db.prepare("SELECT hash,name FROM bucket_keys") {
            if let Ok(rows) = stmt.query_map([], |row| Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?))) {
                for (hash,key) in rows.flatten() {
                    if key.len() <= MAX_KEY_BYTES && digest(key.as_bytes()) == hash { self.keys.insert(hash,key); }
                }
            }
        }
        self.db = Some(db);
    }
}

#[derive(Clone, Deserialize, Serialize)]
struct Publication { id: String, parents: Vec<String>, at: f64, deleted: bool, #[serde(default)] batch: Option<String> }

#[derive(Clone, Deserialize, Serialize)]
struct NamedPublication { pending: bool, commit: Publication }

#[derive(Debug, Serialize)]
pub struct IndexedRecord {
    pub(super) key: String,
    pub(super) revision: String,
    // None means use the existing streaming reader for this immutable value.
    pub(super) value: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordHead {
    pub(super) parents: Vec<String>,
    pub(super) head_id: Option<String>,
    pub(super) deleted: bool,
    pub(super) value: Option<String>,
}

fn pin_bucket(path: &Path) -> Result<File> {
    // On Windows checked() holds every ancestor with no delete sharing. Open
    // the direct child once, without following reparse points; its handle then
    // pins the bucket. Reopening every ancestor for every key is unnecessary.
    #[cfg(windows)]
    { open_directory_handle(path) }
    #[cfg(not(windows))]
    { open_directory(path) }
}

// The caller pins the parent. Open the child without following a redirection.
fn child_file(path: &Path) -> Result<File> {
    #[cfg(not(any(windows, target_os="android")))]
    { return read_regular(path); }
    #[cfg(any(windows, target_os="android"))]
    {
        let mut opts = OpenOptions::new();
        opts.read(true);
        #[cfg(windows)]
        { use std::os::windows::fs::OpenOptionsExt; opts.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT); }
        #[cfg(target_os="android")]
        { use std::os::unix::fs::OpenOptionsExt; opts.custom_flags(libc::O_NOFOLLOW); }
        let file = opts.open(path).map_err(|e| if e.kind()==std::io::ErrorKind::NotFound {missing()} else {fs_error("record_open",e)})?;
        let meta = file.metadata().map_err(io_error)?;
        #[cfg(windows)]
        { use std::os::windows::fs::MetadataExt; if meta.file_attributes() & 0x400 != 0 { return Err(invalid()); } }
        if !meta.is_file() { return Err(invalid()); }
        Ok(file)
    }
}

fn read_text(path: &Path, maximum: usize) -> Result<Option<String>> {
    let file = child_file(path)?;
    if file.metadata().map_err(io_error)?.len() > maximum as u64 { return Ok(None); }
    let mut output = String::new();
    file.take(maximum as u64 + 1).read_to_string(&mut output).map_err(io_error)?;
    Ok((output.len() <= maximum).then_some(output))
}

fn buckets(root: &Path, keys: &mut HashMap<String,String>, db: Option<&Connection>, prefix: &str) -> Result<Vec<(String,String)>> {
    let mut matches = Vec::new();
    for item in fs::read_dir(root).map_err(io_error)? {
        let item=item.map_err(io_error)?;
        let hash=item.file_name().to_string_lossy().into_owned();
        if hash.len()!=64 || !hash.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)) { continue; }
        if let Some(key)=keys.get(&hash) {
            if key.starts_with(prefix) {matches.push((key.clone(),hash));}
            continue;
        }
        if !item.file_type().map_err(io_error)?.is_dir() { continue; }
        let _pin=pin_bucket(&item.path())?;
        let raw=match read_text(&item.path().join("key.json"), MAX_KEY_BYTES) {
            Ok(Some(raw))=>raw, Ok(None)=>return Err(invalid()), Err(e) if e.code=="not_found"=>continue, Err(e)=>return Err(e),
        };
        let Ok(parsed)=serde_json::from_str::<serde_json::Value>(&raw) else {continue;};
        let name=parsed.as_str().ok_or_else(invalid)?.to_owned();
        if digest(name.as_bytes())!=hash {return Err(invalid());}
        if let Some(db)=db {let _=db.execute("INSERT OR REPLACE INTO bucket_keys(hash,name) VALUES(?1,?2)",params![hash,name]);}
        if name.starts_with(prefix) {matches.push((name.clone(),hash.clone()));}
        keys.insert(hash,name);
    }
    matches.sort_by(|a,b|a.0.encode_utf16().cmp(b.0.encode_utf16()));
    Ok(matches)
}

fn file_stamp(meta: &fs::Metadata) -> (u64, u128) {
    let modified=meta.modified().ok().and_then(|m|m.duration_since(std::time::UNIX_EPOCH).ok()).map(|d|d.as_nanos()).unwrap_or(0);
    (meta.len(), modified)
}

fn graph_signature(names: &[(String, u64, u128)]) -> String {
    let mut stamp=Sha256::new();
    for (name,size,modified) in names {
        stamp.update(name.as_bytes());stamp.update(size.to_le_bytes());stamp.update(modified.to_le_bytes());
    }
    format!("{:x}",stamp.finalize())
}

fn publications(path: &Path, db: Option<&Connection>, graphs: &mut HashMap<(String, String), BucketGraphCache>, library: &str, hash: &str) -> Result<Vec<NamedPublication>> {
    let mut names=Vec::new();
    for item in fs::read_dir(path).map_err(io_error)? {
        let item=item.map_err(io_error)?;
        let name=item.file_name().to_string_lossy().into_owned();
        if (name.starts_with("r-")||name.starts_with("p-")) && record_name(&name) && item.file_type().map_err(io_error)?.is_file() {
            let meta=item.metadata().map_err(io_error)?;
            let (len,modified)=file_stamp(&meta);
            names.push((name,len,modified));
        }
    }
    names.sort_unstable();
    let cache_key=(library.to_owned(),hash.to_owned());
    if let Some(mem)=graphs.get(&cache_key) {
        if mem.len()==names.len() && names.iter().all(|(n,sz,m)| mem.get(n).is_some_and(|(csz,cm,_)| csz==sz && cm==m)) {
            return Ok(names.iter().map(|(n,_,_)| mem[n].2.clone()).collect());
        }
    }
    // The format publishes immutable records with unique IDs. Re-enumerating
    // the names detects additions and rollbacks, including another app's writes.
    let signature=graph_signature(&names);
    let mut sqlite_known:HashMap<String,NamedPublication>=HashMap::new();
    if let Some(db)=db {
        let cached:rusqlite::Result<Option<(String,String)>>=db.query_row(
            "SELECT signature,graph FROM publications WHERE library=?1 AND bucket=?2",
            params![library,hash],|row|Ok((row.get(0)?,row.get(1)?))).optional();
        if let Ok(Some((saved_sig,raw)))=cached {
            if let Ok(graph)=serde_json::from_str::<Vec<NamedPublication>>(&raw) {
                if saved_sig==signature && graph.len()==names.len() && graph.iter().zip(&names).all(|(p,(n,_,_))| uuid(&p.commit.id) && p.commit.id==n[2..38] && p.pending==n.starts_with("p-")) {
                    let mut mem=HashMap::with_capacity(names.len());
                    for ((n,sz,m),p) in names.iter().zip(graph.iter()) {
                        mem.insert(n.clone(),(*sz,*m,p.clone()));
                    }
                    graphs.insert(cache_key,mem);
                    return Ok(graph);
                }
                for p in graph {
                    if uuid(&p.commit.id) {
                        let prefix=if p.pending{"p"}else{"r"};
                        sqlite_known.insert(format!("{prefix}-{}.json",p.commit.id),p);
                    }
                }
            }
        }
    }
    let prev_mem=graphs.remove(&cache_key).unwrap_or_default();
    let mut next_mem=HashMap::with_capacity(names.len());
    let mut result=Vec::with_capacity(names.len());
    for (name,sz,m) in &names {
        if *sz==0 {continue;}
        if let Some((_,_,existing))=prev_mem.get(name).filter(|(csz,cm,_)| csz==sz && cm==m) {
            next_mem.insert(name.clone(),(*sz,*m,existing.clone()));
            result.push(existing.clone());
            continue;
        }
        if let Some(existing)=sqlite_known.remove(name) {
            next_mem.insert(name.clone(),(*sz,*m,existing.clone()));
            result.push(existing);
            continue;
        }
        let file=child_file(&path.join(name))?;
        if file.metadata().map_err(io_error)?.len()==0 {continue;}
        let commit:Publication=serde_json::from_reader(file).map_err(|_|invalid())?;
        if commit.id!=name[2..38] || !commit.at.is_finite() {return Err(invalid());}
        let entry=NamedPublication{pending:name.starts_with("p-"),commit};
        next_mem.insert(name.clone(),(*sz,*m,entry.clone()));
        result.push(entry);
    }
    if result.len()==names.len() {
        graphs.insert(cache_key,next_mem);
        if let Some(db)=db.filter(|_| !result.is_empty()) {
            if let Ok(raw)=serde_json::to_string(&result) {let _=db.execute(
                "INSERT OR REPLACE INTO publications(library,bucket,signature,graph) VALUES(?1,?2,?3,?4)",
                params![library,hash,signature,raw]);}
        }
    }
    Ok(result)
}

fn newest(commits: &[&Publication]) -> Option<Publication> {
    let parents:HashSet<_>=commits.iter().flat_map(|c|&c.parents).collect();
    commits.iter().filter(|c|!parents.contains(&c.id)).max_by(|a,b|a.at.total_cmp(&b.at).then(a.id.cmp(&b.id))).map(|c|(**c).clone())
}

fn frontier_heads(commits: &[&Publication]) -> Vec<Publication> {
    let ancestors:HashSet<_>=commits.iter().flat_map(|c|&c.parents).collect();
    let mut heads:Vec<_>=commits.iter().filter(|c|!ancestors.contains(&c.id)).map(|c|(**c).clone()).collect();
    heads.sort_by(|a,b|b.at.total_cmp(&a.at).then(b.id.cmp(&a.id)));
    heads
}

fn write_atomic_record_file(parent: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf> {
    let target=parent.join(name);
    reject_links(&target)?;
    if target.exists() {
        let actual=fingerprint(&mut read_regular(&target)?)?;
        let expected=(bytes.len() as u64, digest(bytes));
        if actual!=expected {return Err(error("conflict","资料库已有不同内容，两个版本均未覆盖。"));}
        return Ok(target);
    }
    let mut scratch=Scratch::new(parent)?;
    scratch.file()?.write_all(bytes).map_err(|e|fs_error("scratch_write",e))?;
    scratch.file()?.flush().map_err(|e|fs_error("scratch_write",e))?;
    scratch.file.take();
    commit_file(&scratch.path,&target,false)?;
    Ok(target)
}

fn batch_visible(root: &Path, library: &str, db: Option<&Connection>, graphs: &mut HashMap<(String, String), BucketGraphCache>, batch: &str) -> Result<bool> {
    let hash=digest(format!("archive-commit:{batch}").as_bytes());
    let path=root.join(&hash);
    if !path.try_exists().map_err(io_error)? {return Ok(false);}
    let _pin=pin_bucket(&path)?;
    let graph=publications(&path,db,graphs,library,&hash)?;
    let plain:Vec<_>=graph.iter().filter(|c|!c.pending).map(|c|&c.commit).collect();
    let Some(current)=newest(&plain).filter(|c|!c.deleted) else {return Ok(false);};
    let text=read_text(&path.join(format!("v-{}.json",current.id)),4096)?.ok_or_else(invalid)?;
    let marker:serde_json::Value=serde_json::from_str(&text).map_err(|_|invalid())?;
    Ok(marker["type"]=="scalar" && marker["value"]==batch)
}

impl FolderService {
    pub(super) fn query_records(&self, id:&str, prefix:&str, exact:Option<&str>, after:Option<&str>,
        limit:Option<usize>, revisions_only:bool) -> Result<Option<Vec<IndexedRecord>>> {
        if !valid_query_prefix(prefix) {return Err(invalid());}
        let key=exact.map(|k|[k]);
        self.query_rows(id,prefix,key.as_ref().map(|k|k.as_slice()),after,limit,revisions_only)
    }

    fn query_rows(&self, id:&str, prefix:&str, exact:Option<&[&str]>, after:Option<&str>,
        limit:Option<usize>, revisions_only:bool) -> Result<Option<Vec<IndexedRecord>>> {
        let (cap,_root_pins)=self.checked(id)?;
        if cap.role!=Role::Records {return Err(invalid());}
        let mut catalog=self.record_catalog.lock().map_err(state_error)?;
        catalog.initialize(&self.cache);
        let RecordCatalog{db,keys,graphs,..}=&mut *catalog;
        let tx=db.as_mut().and_then(|db|db.transaction().ok());
        let connection=tx.as_deref();
        let records = if let Some(keys)=exact {
            let mut matches=Vec::new();
            for &key in keys {
                if !key.starts_with(prefix) || key.len()>MAX_KEY_BYTES {return Err(invalid());}
                let hash=digest(key.as_bytes());
                if cap.path.join(&hash).try_exists().map_err(io_error)? {matches.push((key.to_owned(),hash));}
            }
            matches
        } else { buckets(&cap.path,keys,connection,prefix)? };
        let mut visibility=HashMap::new();
        let mut rows=Vec::new();
        let mut remaining=RESPONSE_BUDGET;
        for (key,hash) in records {
            if rows.len()>=limit.unwrap_or(usize::MAX) {break;}
            if after.is_some_and(|a| key.encode_utf16().cmp(a.encode_utf16()).is_le()) {continue;}
            let path=cap.path.join(&hash);
            let _pin=pin_bucket(&path)?;
            let mut active=Vec::new();
            let graph=publications(&path,connection,graphs,&cap.root_identity,&hash)?;
            for p in &graph {
                if p.pending {
                    let Some(batch)=p.commit.batch.as_deref().filter(|s|uuid(s)) else {continue;};
                    if !visibility.contains_key(batch) {
                        visibility.insert(batch.to_string(),batch_visible(&cap.path,&cap.root_identity,connection,graphs,batch)?);
                    }
                    if visibility.get(batch)!=Some(&true) {continue;}
                }
                active.push(&p.commit);
            }
            if let Some(head)=newest(&active).filter(|v|!v.deleted) {
                let value=if revisions_only {None} else {
                    let raw=read_text(&path.join(format!("v-{}.json",head.id)),remaining.min(2*1024*1024))?;
                    if let Some(s)=&raw {remaining-=s.len();} raw
                };
                rows.push(IndexedRecord{key,revision:head.id,value});
            }
        }
        if let Some(tx)=tx { let _=tx.commit(); }
        Ok(Some(rows))
    }

    pub(super) fn record_head(&self, id: &str, key: &str) -> Result<RecordHead> {
        if key.is_empty() || key.len() > MAX_KEY_BYTES || key.contains('\0') {return Err(invalid());}
        let (cap,_root_pins)=self.checked(id)?;
        if cap.role!=Role::Records {return Err(invalid());}
        let hash=digest(key.as_bytes());
        let path=cap.path.join(&hash);
        if !path.try_exists().map_err(io_error)? {
            return Ok(RecordHead{parents:Vec::new(),head_id:None,deleted:false,value:None});
        }
        let _pin=pin_bucket(&path)?;
        let mut catalog=self.record_catalog.lock().map_err(state_error)?;
        catalog.initialize(&self.cache);
        let RecordCatalog{db,keys,graphs,..}=&mut *catalog;
        let tx=db.as_mut().and_then(|db|db.transaction().ok());
        let connection=tx.as_deref();
        if !keys.contains_key(&hash) {
            if let Ok(Some(raw))=read_text(&path.join("key.json"),MAX_KEY_BYTES) {
                if let Ok(parsed)=serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(name)=parsed.as_str().filter(|n|digest(n.as_bytes())==hash) {
                        if let Some(c)=connection {let _=c.execute("INSERT OR REPLACE INTO bucket_keys(hash,name) VALUES(?1,?2)",params![hash,name]);}
                        keys.insert(hash.clone(),name.to_owned());
                    }
                }
            }
        }
        let graph=publications(&path,connection,graphs,&cap.root_identity,&hash)?;
        let mut visibility=HashMap::new();
        let mut active=Vec::new();
        for p in &graph {
            if p.pending {
                let Some(batch)=p.commit.batch.as_deref().filter(|s|uuid(s)) else {continue;};
                if !visibility.contains_key(batch) {
                    visibility.insert(batch.to_string(),batch_visible(&cap.path,&cap.root_identity,connection,graphs,batch)?);
                }
                if visibility.get(batch)!=Some(&true) {continue;}
            }
            active.push(&p.commit);
        }
        let heads=frontier_heads(&active);
        let parents:Vec<_>=heads.iter().map(|c|c.id.clone()).collect();
        let head=heads.first();
        let deleted=head.is_some_and(|c|c.deleted);
        let head_id=head.map(|c|c.id.clone());
        let value=if heads.len()==1 && !deleted {
            read_text(&path.join(format!("v-{}.json",heads[0].id)),2*1024*1024)?
        } else { None };
        if let Some(tx)=tx { let _=tx.commit(); }
        Ok(RecordHead{parents,head_id,deleted,value})
    }

    pub(super) fn commit_record(&self, id:&str, key:&str, record_id:&str, parents:&[String], at:f64,
        deleted:bool, batch:Option<&str>, value_json:Option<&str>) -> Result<()> {
        if key.is_empty() || key.len()>MAX_KEY_BYTES || key.contains('\0') || !uuid(record_id) ||
            !at.is_finite() || parents.len()>64 || !parents.iter().all(|p|uuid(p)) ||
            batch.is_some_and(|b|!uuid(b)) {
            return Err(invalid());
        }
        if !deleted && value_json.is_none_or(|v| v.is_empty() || v.len()>4*1024*1024) {
            return Err(invalid());
        }
        let (cap,_root_pins)=self.checked(id)?;
        if cap.role!=Role::Records {return Err(invalid());}
        let hash=digest(key.as_bytes());
        let path=cap.path.join(&hash);
        reject_links(&path)?;
        let fresh_bucket=!path.exists();
        if fresh_bucket {
            fs::create_dir(&path).map_err(|e|fs_error("directory_create",e))?;
        }
        let _pin=pin_bucket(&path)?;
        let key_file=path.join("key.json");
        if !key_file.exists() {
            let key_bytes=serde_json::to_vec(key).map_err(|_|invalid())?;
            write_atomic_record_file(&path,"key.json",&key_bytes)?;
        }
        let mut created=Vec::new();
        if let Some(raw_value)=value_json.filter(|_|!deleted) {
            let v_name=format!("v-{record_id}.json");
            created.push(write_atomic_record_file(&path,&v_name,raw_value.as_bytes())?);
        }
        let pub_name=format!("{}-{record_id}.json",if batch.is_some(){"p"}else{"r"});
        let mut commit_obj=serde_json::json!({
            "id": record_id,
            "parents": parents,
            "at": at,
            "deleted": deleted,
        });
        if let Some(b)=batch { commit_obj["batch"]=serde_json::Value::String(b.to_owned()); }
        let pub_bytes=serde_json::to_vec(&commit_obj).map_err(|_|invalid())?;
        let pub_path=write_atomic_record_file(&path,&pub_name,&pub_bytes)?;
        let pub_meta=fs::metadata(&pub_path).ok();
        created.push(pub_path);
        {
            let mut catalog=self.record_catalog.lock().map_err(state_error)?;
            catalog.initialize(&self.cache);
            let RecordCatalog{db,keys,graphs,..}=&mut *catalog;
            if !keys.contains_key(&hash) {
                if let Some(db)=db.as_ref() {
                    let _=db.execute("INSERT OR REPLACE INTO bucket_keys(hash,name) VALUES(?1,?2)",params![hash,key]);
                }
                keys.insert(hash.clone(),key.to_owned());
            }
            if let Some(meta)=pub_meta {
                let (sz,m)=file_stamp(&meta);
                let cache_key=(cap.root_identity.clone(),hash.clone());
                let entry=NamedPublication{
                    pending: batch.is_some(),
                    commit: Publication{id:record_id.to_owned(),parents:parents.to_vec(),at,deleted,batch:batch.map(str::to_owned)},
                };
                if fresh_bucket && !graphs.contains_key(&cache_key) {
                    graphs.insert(cache_key.clone(),HashMap::new());
                }
                if let Some(mem)=graphs.get_mut(&cache_key) {
                    mem.insert(pub_name,(sz,m,entry));
                    let mut sorted:Vec<_>=mem.iter().map(|(n,(s,mo,p))|(n.clone(),*s,*mo,p.clone())).collect();
                    sorted.sort_unstable_by(|a,b|a.0.cmp(&b.0));
                    let names:Vec<_>=sorted.iter().map(|(n,s,mo,_)|(n.clone(),*s,*mo)).collect();
                    let sig=graph_signature(&names);
                    let list:Vec<_>=sorted.into_iter().map(|(_,_,_,p)|p).collect();
                    if let Some(db)=db.as_ref() {
                        if let Ok(raw)=serde_json::to_string(&list) {
                            let _=db.execute("INSERT OR REPLACE INTO publications(library,bucket,signature,graph) VALUES(?1,?2,?3,?4)",
                                params![cap.root_identity,hash,sig,raw]);
                        }
                    }
                }
            }
        }
        let mut rollback=self.rollback_files.lock().map_err(state_error)?;
        if batch.is_some() {
            for file_path in created { rollback.insert(file_path); }
        } else {
            rollback.retain(|p|!p.starts_with(&cap.root));
        }
        Ok(())
    }
}

impl FolderService {
    // A missing published record or payload is false. Unknown legacy encodings
    // are left to the existing file-store pointer resolver in the renderer.
    pub(super) fn has_research_files(&self, records:&str, files:&str, keys:&[String]) -> Result<Vec<Option<bool>>> {
        if keys.len()>128 {return Err(invalid());}
        let (folder,_file_pins)=self.checked(files)?;
        let (records_folder,_record_pins)=self.checked(records)?;
        if folder.role!=Role::Files || records_folder.role!=Role::Records ||
            folder.path.parent()!=records_folder.path.parent() || folder.root_identity!=records_folder.root_identity {
            return Err(invalid());
        }
        let keys:Vec<_>=keys.iter().map(String::as_str).collect();
        let rows=self.query_rows(records,"research:file:",Some(&keys),None,None,false)?.ok_or_else(invalid)?;
        let mut checked=HashMap::new();
        for row in rows {
            let availability=match row.value {
                None=>None,
                Some(raw)=>{
                    let node:serde_json::Value=serde_json::from_str(&raw).map_err(|_|invalid())?;
                    if node["type"]!="blob" {None} else {
                        let name=node["path"].as_str().filter(|name|payload_name(name)).ok_or_else(invalid)?;
                        match child_file(&folder.path.join(name)) {
                            Ok(_handle)=>Some(true),
                            Err(e) if e.code=="not_found"=>Some(false),
                            Err(e)=>return Err(e),
                        }
                    }
                },
            };
            checked.insert(row.key,availability);
        }
        Ok(keys.into_iter().map(|key|checked.get(key).copied().unwrap_or(Some(false))).collect())
    }
}
