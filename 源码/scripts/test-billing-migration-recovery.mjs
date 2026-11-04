// Synthetic-only migration/recovery rehearsal. No arbitrary database path or remote connector.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';

if(process.argv.length!==2)throw Error('No arguments accepted: this script creates only synthetic databases.');
const project=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const expected=path.resolve('C:/Users/aige/Documents/Codex/2026-11-03/task-2/reader-source');
assert.equal(project.toLowerCase(),expected.toLowerCase(),'Run only the authorized project-b copy');
const parent=path.join(project,'tmp');
if(!fs.existsSync(parent))fs.mkdirSync(parent);
assert.equal(fs.realpathSync(parent).toLowerCase(),parent.toLowerCase(),'tmp must not be a junction/symlink');
assert.ok(!fs.lstatSync(parent).isSymbolicLink());
const root=fs.mkdtempSync(path.join(parent,'billing-migration-recovery-'));
const guard=target=>{const absolute=path.resolve(target);assert.ok(absolute.startsWith(root+path.sep),'Outside isolated run directory');assert.equal(fs.realpathSync(path.dirname(absolute)),root);if(fs.existsSync(absolute))assert.ok(!fs.lstatSync(absolute).isSymbolicLink());return absolute;};
const file=name=>guard(path.join(root,name));
const write=(name,value)=>fs.writeFileSync(file(name),typeof value==='string'?value:JSON.stringify(value,null,2)+'\n');
const logs=[];const log=(name,data)=>{const value={check:name,...data};logs.push(value);console.log(JSON.stringify(value));};
const hash=value=>createHash('sha256').update(typeof value==='string'||value instanceof Uint8Array?value:JSON.stringify(value)).digest('hex');
const quote=name=>'"'+name.replaceAll('"','""')+'"';
const migrationDir=path.join(project,'drizzle');
const migrations=fs.readdirSync(migrationDir).filter(n=>/^\d{4}.*\.sql$/.test(n)).sort();
const sql=name=>fs.readFileSync(path.join(migrationDir,name),'utf8').replace(/^\uFEFF/,'');
const runMigrations=migrations.filter(n=>Number(n.slice(0,4))>=23&&Number(n.slice(0,4))<=26);
assert.equal(runMigrations.length,4);
const connections=new Set();
function open(name,options={}){const db=new DatabaseSync(file(name),options);connections.add(db);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000');return db;}
function close(db){db.close();connections.delete(db);}
function rows(db,query){const s=db.prepare(query);s.setReadBigInts(true);return s.all();}
function cell(v){if(typeof v==='bigint')return {type:'integer',value:String(v)};if(v instanceof Uint8Array)return {type:'blob',hex:Buffer.from(v).toString('hex')};return {type:v===null?'null':typeof v,value:v};}
function snapshot(db,names){const tables=names||db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(r=>r.name);const schemas=db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all().filter(r=>tables.includes(r.tbl_name));const data={};let rowCount=0,nonempty=0,blobs=0;for(const table of tables){const values=rows(db,'SELECT * FROM '+quote(table)).map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>{if(v instanceof Uint8Array)blobs++;return [k,cell(v)];}))).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));data[table]={columns:db.prepare('PRAGMA table_xinfo('+quote(table)+')').all(),foreignKeys:db.prepare('PRAGMA foreign_key_list('+quote(table)+')').all(),rows:values};rowCount+=values.length;if(values.length)nonempty++;}return {tables,schemas,data,summary:{tableCount:tables.length,nonemptyTables:nonempty,rowCount,blobCells:blobs},sha256:hash({schemas,data})};}
function health(db,label){assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(r=>r.integrity_check),['ok']);assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);log(label,{foreignKeys:'ok',integrity:'ok'});}
function preserved(db,baseline,label){const current=snapshot(db,baseline.tables);assert.deepEqual(current,baseline,label);log(label,{...current.summary,sha256:current.sha256});}
function insert(db,table,record){const keys=Object.keys(record);db.prepare(`INSERT INTO ${quote(table)} (${keys.map(quote)}) VALUES (${keys.map(()=>'?')})`).run(...Object.values(record));}
try{
 const db=open('baseline.sqlite');db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
 for(const name of migrations.filter(n=>Number(n.slice(0,4))<=22))db.exec(sql(name));
 const bytes=Buffer.from([0,1,2,127,128,254,255,...Buffer.from('原文\nUnicode 🧪 café\u0000')]);
 const text='原文\nUnicode 🧪 café\u0000 end';
 const payload=JSON.stringify({text,note:'批注与进度',anchor:{chapterIndex:2,paragraphIndex:3,offset:4},paidCache:{summary:'已付费结果',tokens:42},byteHex:bytes.toString('hex')});
 const ordinary=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'reading_book_fts%' ORDER BY name").all().map(r=>r.name);
 const priority=['transight_auth_users','reading_favorites'];
 const ordered=[...priority,...ordinary.filter(n=>!priority.includes(n))];
 db.exec('BEGIN IMMEDIATE');
 for(const table of ordered){for(let i=0;i<2;i++){
  const owner='synthetic-user-'+i;const overrides={id:table==='transight_auth_users'?owner:`${table}-${i}`,owner_id:owner,user_id:owner,book_id:'book-'+i,object_key:'text-'+i,version:1,kind:'note',favorite_id:'reading_favorites-'+i,name:'合成用户 '+i,username:'fixture_'+i,email:`fixture${i}@example.invalid`,token:'NOT-A-REAL-SESSION-'+i,account_id:owner,provider_id:'credential',password:'SYNTHETIC-NOT-A-LOGIN-HASH',encrypted_key:'SYNTHETIC-NOT-AN-API-KEY',format:'txt',title:'合成书 📚 '+i,author:'作者',content:text,text,search_text:'synthetic migration preservation unicode',day:'2026-11-03',last_rating:'good',status:'ready',phase:'complete',service:'generic',endpoint:'https://example.invalid',data_base64:bytes.toString('base64'),sha256:hash(bytes),byte_length:bytes.length,part_count:1,part_index:0,revision:2,progress:37,chapter_index:2,page_index:4};
  const record={};for(const c of db.prepare('PRAGMA table_info('+quote(table)+')').all()){
   if(table==='reading_book_chunks'&&c.name==='id'){record.id=i+1;continue;}
   if(Object.hasOwn(overrides,c.name))record[c.name]=overrides[c.name];
   else if(c.name.endsWith('_json'))record[c.name]=payload;
   else if(/INT|REAL|NUM/.test(c.type.toUpperCase()))record[c.name]=c.name.endsWith('_at')?1793664000000+i:1+i;
   else if(c.type.toUpperCase()==='BLOB')record[c.name]=bytes;
   else record[c.name]=`${table}:${c.name}:${i}:中文🧪`;
  }insert(db,table,record);
 }}db.exec('COMMIT');
 // FTS supplies genuine BLOB cells in its existing shadow tables, not an invented app column.
 assert.equal(db.prepare("SELECT count(*) n FROM reading_book_fts WHERE reading_book_fts MATCH 'preservation'").get().n,2);
 health(db,'baseline health');
 const baseline=snapshot(db);write('baseline-snapshot.json',baseline);
 const wal=file('baseline.sqlite-wal');assert.ok(fs.existsSync(wal)&&fs.statSync(wal).size>0);
 const engine={node:process.version,sqlite:db.prepare('SELECT sqlite_version() v').get().v,journalMode:db.prepare('PRAGMA journal_mode').get().journal_mode,foreignKeys:db.prepare('PRAGMA foreign_keys').get().foreign_keys};
 const mainFileBytes=fs.statSync(file('baseline.sqlite')).size,logicalDatabaseBytes=db.prepare('PRAGMA page_count').get().page_count*db.prepare('PRAGMA page_size').get().page_size;
 assert.ok(mainFileBytes<logicalDatabaseBytes,'Main file alone must lack committed WAL pages at backup time');
 log('persistent synthetic baseline',{root,...engine,...baseline.summary,sha256:baseline.sha256,walBytes:fs.statSync(wal).size,mainFileBytes,logicalDatabaseBytes,seededApplicationTables:ordinary.length,pdfBytesSha256:hash(bytes),rowsByTable:Object.fromEntries(Object.entries(baseline.data).map(([name,value])=>[name,value.rows.length]))});
 const pages=await backup(db,file('pre-billing-backup.sqlite'),{rate:8});
 const saved=open('pre-billing-backup.sqlite',{readOnly:true});preserved(saved,baseline,'online WAL backup preserves all values/schema');health(saved,'backup health');
 await backup(saved,file('migrated.sqlite'));close(saved);close(db);
 const working=open('migrated.sqlite');
 for(const name of runMigrations){
  const before=snapshot(working);const source=sql(name);
  for(const mode of ['mid-DDL','after-DDL']){
   working.exec('BEGIN IMMEDIATE');let failed=false;
   try{working.exec(mode==='mid-DDL'?source.slice(0,source.indexOf(';')+1):source);working.exec('INSERT INTO __intentional_missing_table__ VALUES (1)');}catch{failed=true;working.exec('ROLLBACK');}
   assert.ok(failed);assert.deepEqual(snapshot(working),before);health(working,`${name} ${mode} rollback health`);
   log('failed migration leaves no partial schema/data',{migration:name,injection:mode,sha256:before.sha256});
  }
  working.exec('BEGIN IMMEDIATE');try{working.exec(source);working.exec('COMMIT');}catch(error){working.exec('ROLLBACK');throw error;}
  const objects=[...source.matchAll(/CREATE\s+(TABLE|TRIGGER|INDEX)\s+(\w+)/gi)].map(m=>({type:m[1].toLowerCase(),name:m[2]}));
  for(const object of objects)assert.ok(working.prepare('SELECT 1 FROM sqlite_schema WHERE type=? AND name=?').get(object.type,object.name));
  preserved(working,baseline,`${name} old schema and every typed field unchanged`);health(working,`${name} migrated health`);
  write(name.slice(0,4)+'-snapshot.json',snapshot(working));log('migration objects verified',{migration:name,objects});
 }
 // Exercise the new triggers beside the original auth/reading/research tables.
 const actor='synthetic-user-1',owner='synthetic-user-0';
 insert(working,'billing_admin_roles',{user_id:actor,granted_at:1,granted_by:'synthetic-test'});
 insert(working,'billing_admin_operations',{id:'synthetic-credit',actor_id:actor,target_id:owner,action:'credit',amount:1000,reason:'synthetic seed credit',payload:'{}',created_at:1});
 const price=JSON.stringify({version:'synthetic-only',model:'synthetic',maxInputTokens:100,maxOutputTokens:100,hit:1,miss:2,output:3,conversionNumerator:1,conversionDenominator:1000});
 const reserve=id=>insert(working,'billing_reservations',{id,owner_id:owner,request_id:id,model:'synthetic',price_json:price,reserved_amount:100,status:'pending',reason:'usage_unknown: synthetic evidence test',created_at:2,updated_at:2});
 reserve('synthetic-settle');reserve('synthetic-release');
 assert.equal(working.prepare('SELECT reserved FROM billing_wallets WHERE owner_id=?').get(owner).reserved,200);
 const reconcile=(id,reservation,action,actorId=actor)=>insert(working,'billing_reconciliations',{id,reservation_id:reservation,actor_id:actorId,action,payload:'{}',evidence:'SYNTHETIC provider evidence',reason:'synthetic verified',usage_json:action==='settle'?'{}':null,response_id:action==='settle'?'synthetic-response':null,actual_cost:action==='settle'?50000:null,charged_amount:action==='settle'?50:null,created_at:3});
 assert.throws(()=>reconcile('denied','synthetic-release','release',owner),/forbidden/);
 reconcile('synthetic-settle-op','synthetic-settle','settle');reconcile('synthetic-release-op','synthetic-release','release');
 assert.deepEqual({...working.prepare('SELECT balance,reserved FROM billing_wallets WHERE owner_id=?').get(owner)},{balance:950,reserved:0});
 assert.equal(working.prepare('SELECT count(*) n FROM billing_ledger').get().n,2);
 assert.equal(working.prepare('SELECT count(*) n FROM billing_audit').get().n,3);
 assert.throws(()=>reconcile('repeat-final','synthetic-release','release'),/not_unknown_pending/);
 for(const table of ['billing_ledger','billing_audit','billing_reconciliations','billing_admin_operations'])assert.throws(()=>working.exec('DELETE FROM '+quote(table)),/immutable/);
 preserved(working,baseline,'new billing and old application data coexist unchanged');health(working,'coexistence health');
 // Old application operations remain usable in the same migrated database; roll back fixture edits.
 working.exec('BEGIN');working.prepare('UPDATE library_books SET progress=88 WHERE owner_id=?').run(owner);assert.equal(working.prepare('SELECT progress FROM library_books WHERE owner_id=?').get(owner).progress,88);
 assert.equal(working.prepare("SELECT count(*) n FROM reading_book_fts WHERE reading_book_fts MATCH 'preservation'").get().n,2);
 assert.equal(Buffer.from(working.prepare('SELECT data_base64 FROM research_pdf_chunks WHERE owner_id=?').get(owner).data_base64,'base64').equals(bytes),true);
 working.exec('ROLLBACK');preserved(working,baseline,'legacy progress write/read rollback and PDF bytes/FTS preserved');
 const coexistence=snapshot(working);write('coexistence-snapshot.json',coexistence);log('coexistence full database statistics',{...coexistence.summary,sha256:coexistence.sha256});close(working);
 // All rehearsal DB connections are closed before restore to a NEW path.
 assert.equal(connections.size,0);const backupSource=open('pre-billing-backup.sqlite',{readOnly:true});await backup(backupSource,file('restored-baseline.sqlite'));close(backupSource);
 const restored=open('restored-baseline.sqlite');const restoredSnapshot=snapshot(restored);assert.deepEqual(restoredSnapshot,baseline);health(restored,'restored baseline health');
 assert.equal(restored.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'billing_%'").get().n,0);
 write('restored-snapshot.json',restoredSnapshot);log('restore to separate new path matches original schema/data',{path:file('restored-baseline.sqlite'),sha256:restoredSnapshot.sha256,...restoredSnapshot.summary});close(restored);
 const report={status:'PASS',scope:'synthetic server SQLite tables only; excludes browser IndexedDB/OPFS and R2/external files; no user database or remote D1 access',root,engine,backupPages:pages,baselineSha256:baseline.sha256,restoredSha256:restoredSnapshot.sha256,migrationSha256:Object.fromEntries(runMigrations.map(n=>[n,hash(sql(n))])),databaseFileSha256:Object.fromEntries(['baseline.sqlite','pre-billing-backup.sqlite','migrated.sqlite','restored-baseline.sqlite'].map(n=>[n,hash(fs.readFileSync(file(n)))])),logs};
 write('report.json',report);write('stdout.jsonl',logs.map(v=>JSON.stringify(v)).join('\n')+'\n');
 console.log('PASS synthetic migration preservation and recovery; report='+file('report.json'));
}finally{for(const db of connections)try{db.close();}catch{}}
