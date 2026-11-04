// Renderer/provider integration with an explicitly mocked native IPC transport.
// Real synthetic disk bytes, original DiskRecords/IndexedDB/OPFS/backup helpers.
// This is NOT a real OS picker, native command, installed-App or release test.
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';
import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';import {build,mergeConfig} from 'vite';
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),reader=process.env.TRANSIGHT_READER_ROOT || (fs.existsSync(path.resolve(app,'../reader-source/components')) ? path.resolve(app,'../reader-source') : path.resolve(app,'..'));
const out=path.join(app,'test-results/native-folder'),scratch=fs.mkdtempSync(path.join(outExists(),'renderer-synthetic-'));
function outExists(){fs.mkdirSync(out,{recursive:true});return out;}
const scope='Renderer native-folder provider via explicit IPC mock; real synthetic host files plus original disk-library, DiskRecords, IndexedDB, OPFS and copy/archive helpers. Excludes OS folder dialog, Rust command IPC and installed/release App.';
const checks=[],counts={},caps=new Map(),byPath=new Map(),writers=new Map(),reads=new Map(),readPaths=new Map(),grants=new Map(),staged=new Set();let selection,failWrite=false,fakeTooLarge=false,payloadReadBytes=0,failBatchMarker=false,pendingCommits=0;
const hash=b=>createHash('sha256').update(b).digest('hex');
function cap(file,kind='directory'){const key=kind+':'+file;let id=byPath.get(key);if(!id){id=randomUUID();byPath.set(key,id);caps.set(id,{file,kind});}return{id,name:path.basename(file),kind};}
function get(id){const value=caps.get(id);assert.ok(value,'opaque capability must exist');return value;}
function report(status,error){fs.writeFileSync(path.join(out,'renderer-report.json'),JSON.stringify({status,scope,checks,counts,error,scratch},null,2));}
async function ipc(command,args={}){
  counts[command]=(counts[command]||0)+1;assert.ok(!('path'in args)&&!('uri'in args)&&!('target'in args),'no renderer OS paths');
  if(command==='native_folder_pick')return selection?cap(selection):null;
  if(command==='native_folder_restore')return grants.has(args.libraryId)?cap(grants.get(args.libraryId)):null;
  if(command==='native_folder_remember'){const file=get(args.id).file;const marker=JSON.parse(fs.readFileSync(path.join(file,'transight-library.json')));assert.equal(marker.id,args.libraryId);grants.set(args.libraryId,file);staged.delete(file);return;}
  if(command==='native_folder_child'){
    assert.ok(args.name&&!/[\\/:]/.test(args.name)&&args.name!=='.'&&args.name!=='..');const file=path.join(get(args.id).file,args.name);
    if(args.kind==='directory'&&args.create&&!fs.existsSync(file)){fs.mkdirSync(file);if(args.name.startsWith('Transight-'))staged.add(file);}
    if(!args.create&&!fs.existsSync(file))throw {code:'not_found',message:'synthetic missing file'};
    return cap(file,args.kind);
  }
  if(command==='native_folder_list')return fs.readdirSync(get(args.id).file,{withFileTypes:true}).map(item=>cap(path.join(get(args.id).file,item.name),item.isDirectory()?'directory':'file'));
  if(command==='native_folder_write_begin'){const id=randomUUID(),file=get(args.id).file;writers.set(id,{file,chunks:[],bytes:0});return{id};}
  if(command==='native_folder_write'){if(failWrite){failWrite=false;throw{code:'file_io',message:'synthetic disk write failure'};}const writer=writers.get(args.id);assert.equal(args.offset,writer.bytes);assert.ok(args.bytes.length<=256*1024);const bytes=Buffer.from(args.bytes);writer.chunks.push(bytes);writer.bytes+=bytes.length;return writer.bytes;}
  if(command==='native_folder_write_abort'){writers.delete(args.id);return;}
  if(command==='native_folder_write_finish'){const writer=writers.get(args.id),bytes=Buffer.concat(writer.chunks);const filename=path.basename(writer.file),keyFile=path.join(path.dirname(writer.file),'key.json');if(filename.startsWith('p-'))pendingCommits++;if(failBatchMarker&&filename.startsWith('r-')&&fs.existsSync(keyFile)&&JSON.parse(fs.readFileSync(keyFile)).startsWith('archive-commit:'))throw {code:'file_io',message:'synthetic interrupted import before publication'};assert.equal(bytes.length,args.expectedBytes);assert.equal(hash(bytes),args.expectedSha256);if(fs.existsSync(writer.file))assert.deepEqual(fs.readFileSync(writer.file),bytes);else fs.writeFileSync(writer.file,bytes,{flag:'wx'});writers.delete(args.id);return{bytes:bytes.length,sha256:hash(bytes)};}
  if(command==='native_folder_read_begin'){const bytes=fs.readFileSync(get(args.id).file),id=randomUUID();reads.set(id,bytes);readPaths.set(id,get(args.id).file);return{id,name:path.basename(get(args.id).file),bytes:fakeTooLarge?1024*1024*1024+1:bytes.length,sha256:hash(bytes)};}
  if(command==='native_files_read_import'){const bytes=reads.get(args.id);assert.ok(bytes);if(path.basename(path.dirname(readPaths.get(args.id)))==='files')payloadReadBytes+=args.length;return Array.from(bytes.subarray(args.offset,args.offset+args.length));}
  if(command==='native_files_release_import'){reads.delete(args.id);readPaths.delete(args.id);return;}
  if(command==='native_folder_remove'){const file=path.join(get(args.id).file,args.name);if(failBatchMarker&&args.name.startsWith('p-'))throw {code:'file_io',message:'synthetic connection lost before cleanup'};if(args.recursive){assert.ok(staged.has(file),'only unpublished synthetic staging');fs.rmSync(file,{recursive:true});staged.delete(file);}else fs.unlinkSync(file);return;}
  throw Error('Unexpected IPC '+command);
}
const source=name=>JSON.stringify(path.join(reader,name).replaceAll('\\','/'));
const entry='virtual:native-folder-provider-test',code=`
import * as native from ${JSON.stringify(path.join(app,'src/native-folder.ts').replaceAll('\\','/'))};
import * as disk from ${source('lib/local-data/disk-library.ts')};
import * as db from ${source('lib/local-data/database.ts')};
import * as files from ${source('lib/local-data/file-store.ts')};
import * as archive from ${source('lib/local-data/backup.ts')};
window.__folderTest={native,disk,db,files,archive};native.installNativeFolderStorage();`;
const config=(await import(pathToFileURL(path.join(app,'vite.config.ts')).href)).default;
await build(mergeConfig(config,{configFile:false,root:app,publicDir:false,logLevel:'warn',plugins:[{name:'native-folder-test',resolveId(id){if(id===entry)return'\0'+entry;},load(id){if(id==='\0'+entry)return code;}}],build:{outDir:out,emptyOutDir:false,minify:false,sourcemap:false,rollupOptions:{input:entry,output:{format:'iife',inlineDynamicImports:true,entryFileNames:'renderer-fixture.js'}}}}));
const server=http.createServer((_req,res)=>{res.setHeader('content-type','text/html');res.end('<!doctype html><title>Synthetic native-folder provider test</title>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
let browser;report('RUNNING');
async function check(name,work){await work();checks.push({name,status:'PASS'});console.log('PASS '+name);report('RUNNING');}
try{
  browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext();const page=await context.newPage();await page.exposeFunction('__folderIPC',ipc);await page.addInitScript(()=>{window.__TAURI_INTERNALS__={invoke:(command,args)=>window.__folderIPC(command,args)};});
  const load=async()=>{await page.goto(`http://127.0.0.1:${server.address().port}`);await page.addScriptTag({path:path.join(out,'renderer-fixture.js')});};await load();
  const selected=path.join(scratch,'selected');fs.mkdirSync(selected);fs.writeFileSync(path.join(selected,'unrelated.txt'),'original untouched');
  await check('real native-provider contract cancels without changing browser workspace',async()=>{selection=null;const value=await page.evaluate(async()=>{localStorage.setItem('transight.active-workspace','local-default');try{await __folderTest.native.selectNativeFolderLibrary();return false;}catch(e){return{name:e.name,state:__folderTest.disk.getDiskLibraryState(),workspace:localStorage.getItem('transight.active-workspace')}}});assert.equal(value.name,'AbortError');assert.equal(value.workspace,'local-default');assert.equal(value.state.status,'browser');});
  selection=selected;let first;
  await check('ordinary nonempty selected folder gets new dedicated .transight library without replacing existing files',async()=>{first=await page.evaluate(()=>__folderTest.native.selectNativeFolderLibrary());assert.ok(first.id.startsWith('folder-'));assert.equal(fs.readFileSync(path.join(selected,'unrelated.txt'),'utf8'),'original untouched');assert.ok(fs.existsSync(path.join(selected,first.name,'transight-library.json')));});
  if(!process.argv.includes('--merge-only')) {
  await check('original DiskRecords saves structured records and large binary blobs through chunked native transport',async()=>{await page.evaluate(async id=>{await __folderTest.db.localSet(id,'synthetic:note',{text:'preserved native folder',date:new Date('2026-01-01')});await __folderTest.files.writeLocalFile(id,'synthetic:file',new Blob([new Uint8Array(700000).fill(73)],{type:'application/pdf'}));const blob=await __folderTest.files.readLocalFile(id,'synthetic:file');if(blob.size!==700000||new Uint8Array(await blob.arrayBuffer())[10]!==73)throw Error('blob mismatch');},first.id);});
  await check('content cache deduplicates concurrent repeated reads while each request revalidates native source',async()=>{const before={...counts};await page.evaluate(async id=>{await Promise.all(Array.from({length:12},()=>__folderTest.files.readLocalFile(id,'synthetic:file')));},first.id);assert.ok(counts.native_folder_read_begin-before.native_folder_read_begin>=12);assert.equal(counts.native_files_read_import-before.native_files_read_import,0);assert.equal(reads.size,0);const files=await page.evaluate(async()=>{let count=0;const root=await navigator.storage.getDirectory();const cache=await root.getDirectoryHandle('transight-native-folder-read-cache-v1');for await(const session of cache.values()){for await(const entry of session.values())if(entry.kind==='file')count++;}return count;});assert.equal(files,1);});
  await check('concurrent cold reads share one verified large payload transfer',async()=>{await page.evaluate(id=>__folderTest.files.writeLocalFile(id,'synthetic:second-file',new Blob([new Uint8Array(900000).fill(74)])),first.id);const before=payloadReadBytes;await page.evaluate(id=>Promise.all(Array.from({length:12},()=>__folderTest.files.readLocalFile(id,'synthetic:second-file'))),first.id);assert.equal(payloadReadBytes-before,900000);assert.equal(reads.size,0);});
  await check('over-budget read refuses before IPC byte allocation and releases native snapshot',async()=>{fakeTooLarge=true;await assert.rejects(()=>page.evaluate(id=>__folderTest.files.readLocalFile(id,'synthetic:file'),first.id));fakeTooLarge=false;assert.equal(reads.size,0);});
  await check('native grant restores same library after renderer restart without structured-cloning native handles into IDB',async()=>{await load();await page.evaluate(()=>__folderTest.disk.restoreDiskLibrary());const value=await page.evaluate(async id=>({state:__folderTest.disk.getDiskLibraryState(),note:await __folderTest.db.localGet(id,'synthetic:note'),blobSize:(await __folderTest.files.readLocalFile(id,'synthetic:file')).size}),first.id);assert.equal(value.state.id,first.id);assert.equal(value.note.text,'preserved native folder');assert.equal(value.blobSize,700000);});
  await check('legacy IndexedDB and OPFS copy uses original backup helper into new library and preserves source',async()=>{await page.evaluate(async()=>{await __folderTest.db.localSet('local-default','notes:synthetic-legacy',{note:'source retained'});await __folderTest.files.writeLocalFile('local-default','english:file:synthetic-legacy',new Blob(['original legacy bytes']));});const result=await page.evaluate(async()=>{const target=await __folderTest.native.selectNativeFolderLibrary({copyLegacyWorkspace:'local-default'});return{target,source:await __folderTest.db.localGet('local-default','notes:synthetic-legacy'),copy:await __folderTest.db.localGet(target.id,'notes:synthetic-legacy'),blob:await(await __folderTest.files.readLocalFile(target.id,'english:file:synthetic-legacy')).text()};});assert.notEqual(result.target.id,first.id);assert.equal(result.source.note,'source retained');assert.deepEqual(result.source,result.copy);assert.equal(result.blob,'original legacy bytes');});
  await check('failed native copy or cancelled activation preserves active and original source libraries',async()=>{const active=await page.evaluate(()=>__folderTest.disk.getDiskLibraryState().id);failWrite=true;await assert.rejects(()=>page.evaluate(()=>__folderTest.native.selectNativeFolderLibrary({copyLegacyWorkspace:'local-default'})));await assert.rejects(()=>page.evaluate(()=>__folderTest.native.selectNativeFolderLibrary({copyLegacyWorkspace:'local-default',beforeActivate:async()=>false})));const value=await page.evaluate(async()=>({active:__folderTest.disk.getDiskLibraryState().id,source:await __folderTest.db.localGet('local-default','notes:synthetic-legacy')}));assert.equal(value.active,active);assert.equal(value.source.note,'source retained');assert.equal(staged.size,0);});
  await check('original ZIP restore publishes only a new staged folder, with prior library unchanged',async()=>{const value=await page.evaluate(async()=>{const source=__folderTest.disk.getDiskLibraryState().id,chunks=[];await __folderTest.archive.writeLocalArchive(source,new WritableStream({write(chunk){chunks.push(chunk)}}));const target=await __folderTest.disk.prepareDiskLibraryImport();try{await __folderTest.archive.restoreLocalArchive(target.id,[new File(chunks,'synthetic-migration.zip')]);const note=await __folderTest.db.localGet(target.id,'notes:synthetic-legacy');await target.activate();return{source,target:target.id,note,original:await __folderTest.db.localGet(source,'notes:synthetic-legacy')};}catch(e){await target.discard();throw e;}});assert.notEqual(value.source,value.target);assert.deepEqual(value.note,value.original);assert.equal(value.note.note,'source retained');});
  await check('small metadata safely evicts cache mappings beyond its memory budget and remains readable',async()=>{await page.evaluate(async()=>{const id=__folderTest.disk.getDiskLibraryState().id;for(let i=0;i<72;i++){const value=String(i)+':'+ 'x'.repeat(250000);await __folderTest.db.localSet(id,'notes:cache-budget-'+i,value);if(await __folderTest.db.localGet(id,'notes:cache-budget-'+i)!==value)throw Error('metadata mismatch');}if(!(await __folderTest.db.localGet(id,'notes:cache-budget-0')).startsWith('0:'))throw Error('evicted metadata unreadable');});assert.equal(reads.size,0);});

  }
  let mergeOwner;
  await check('append merges all three shelves, preserves current progress and links imported annotations and favorites',async()=>{
    const result=await page.evaluate(async()=>{
      const {disk,db,archive}=__folderTest,owner=disk.getDiskLibraryState().id,remote='synthetic-other-device';
      const book=(id,text)=>({id,title:'Test '+id,author:'Synthetic',format:'TXT',chapters:[{id:'chapter-1',title:'Chapter',paragraphs:[text]}]});
      const entry=id=>({id,title:'Test '+id,author:'Synthetic',format:'TXT',chapterCount:1,progress:71,chapter:0,page:0,updatedAt:20,isSample:false});
      const note=(text,revision)=>({id:'same-note',kind:'note',contentRevision:revision,range:{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:1},text:'S'},color:'yellow',note:text,createdAt:1,updatedAt:1});
      const sha=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
      const pdf='Synthetic PDF fixture bytes',id='pdf-'+await sha(pdf);
      const paper=text=>({id,name:'paper.pdf',title:'Synthetic paper',size:pdf.length,pageCount:4,page:2,createdAt:1,updatedAt:2,
        notes:[{id:'same-note',page:1,quote:'Selected',content:text,createdAt:1}],highlights:[],
        noteVersions:{'same-note':1},highlightVersions:{},revision:1});
      const state=(bookId,contentRevision,text,progress)=>({bookId,contentRevision,readingType:'general',sourceLanguage:'zh',readingProfile:'chinese',
        position:{chapter:0,paragraph:0,offset:1},annotations:[note(text,contentRevision)],version:1,updatedAt:1,progress});
      const revision='sha256-'+await sha(JSON.stringify([['chapter-1','Chapter',['Same text']]]));
      await Promise.all([
        db.localSet(owner,'english:book:colliding',book('colliding','Local English')),
        db.localSet(owner,'english:entry:colliding',entry('colliding')),
        db.localSet(owner,'chinese:book:local-cn',book('local-cn','Same text')),
        db.localSet(owner,'chinese:entry:local-cn',entry('local-cn')),
        db.localSet(owner,'chinese:state:local-cn',state('local-cn',revision,'Local Chinese',65)),
        db.localSet(owner,'research:paper:'+id,paper('Local research')),
        db.localSet(owner,'research:file:'+id,new Blob([pdf],{type:'application/pdf'})),
        db.localSet(remote,'english:book:colliding',book('colliding','Remote English')),
        db.localSet(remote,'english:entry:colliding',entry('colliding')),
        db.localSet(remote,'english:file:colliding',new Blob(['Remote English'])),
        db.localSet(remote,'chinese:book:remote-cn',book('remote-cn','Same text')),
        db.localSet(remote,'chinese:entry:remote-cn',entry('remote-cn')),
        db.localSet(remote,'chinese:state:remote-cn',state('remote-cn',revision,'Remote Chinese',20)),
        db.localSet(remote,'research:paper:'+id,{...paper('Remote research'),page:3}),
        db.localSet(remote,'research:file:'+id,new Blob([pdf],{type:'application/pdf'})),
        db.localSet(remote,'favorites:remote-word',{id:'remote-word',bookId:'colliding',kind:'word',bookTitle:'Remote English',chapterTitle:'Chapter',text:'Remote',meaning:'test',context:'Remote English',anchor:{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:6}},createdAt:1,available:true,details:{}}),
      ]);
      const chunks=[];
      await archive.writeLocalArchive(remote,new WritableStream({write(chunk){chunks.push(chunk);}}));
      const zip=new File(chunks,'other-device.zip');
      let changed=0;
      const off=db.subscribeLocalData(event=>{if(event.workspace===owner&&event.key===db.archiveMergeKey)changed++;});
      const merged=await archive.mergeLocalArchive(owner,[zip]);
      const repeated=await archive.mergeLocalArchive(owner,[zip]);
      off();
      const books=await db.localList(owner,'english:book:');
      const copy=books.find(row=>row.value.id!=='colliding').value;
      const favorites=(await db.localList(owner,'favorites:')).map(row=>row.value);
      return {owner,merged,repeated,changed,copy,books:books.length,kept:(await db.localGet(owner,'english:entry:colliding')).progress,
        chinese:await db.localGet(owner,'chinese:state:local-cn'),chineseEntries:(await db.localList(owner,'chinese:entry:')).length,
        research:await db.localGet(owner,'research:paper:'+id),favorites,file:await(await db.localGet(owner,'english:file:'+copy.id)).text(),
        active:disk.getDiskLibraryState().id,archiveMarkers:(await db.localList(owner,'')).filter(row=>row.key.startsWith('archive-commit:')).length};
    });
    mergeOwner=result.owner;
    assert.equal(result.active,result.owner);assert.equal(result.merged.books,1);assert.equal(result.merged.papers,0);assert.equal(result.merged.annotations,2);assert.equal(result.merged.favorites,1);assert.equal(result.repeated.written,0);assert.equal(result.changed,1);assert.equal(result.archiveMarkers,0);
    assert.equal(result.books,2);assert.equal(result.kept,71);assert.match(result.copy.id,/^imported-/);assert.equal(result.copy.chapters[0].paragraphs[0],'Remote English');assert.equal(result.file,'Remote English');
    assert.equal(result.chineseEntries,1);assert.equal(result.chinese.progress,65);assert.deepEqual(result.chinese.annotations.map(a=>a.note),['Local Chinese','Remote Chinese']);
    assert.equal(result.research.page,2);assert.deepEqual(result.research.notes.map(a=>a.content),['Local research','Remote research']);
    assert.equal(result.favorites[0].bookId,result.copy.id);
    const {start,end}=result.favorites[0].anchor;
    assert.equal(result.copy.chapters[start.chapter].paragraphs[start.paragraph].slice(start.offset,end.offset),'Remote');
  });
  await check('interrupted batch is invisible after restart and valid retry publishes once',async()=>{
    await page.evaluate(async()=>{
      const {archive,db}=__folderTest,remote='synthetic-interrupted-device',chunks=[];
      await db.localSet(remote,'notes:retry-a',{note:'first'});
      await db.localSet(remote,'notes:retry-b',{note:'second'});
      await archive.writeLocalArchive(remote,new WritableStream({write(chunk){chunks.push(chunk);}}));
      await db.localSet(remote,'fixture:zip',new Blob(chunks));
    });
    const merge=()=>page.evaluate(async owner=>{
      const {archive,db}=__folderTest,zip=await db.localGet('synthetic-interrupted-device','fixture:zip');
      return archive.mergeLocalArchive(owner,[new File([zip],'retry.zip')]);
    },mergeOwner);
    failBatchMarker=true;
    await assert.rejects(merge);
    assert.ok(pendingCommits>=2);
    failBatchMarker=false;
    await load();
    await page.evaluate(()=>__folderTest.disk.restoreDiskLibrary());
    const notes=()=>page.evaluate(id=>__folderTest.db.localList(id,'notes:retry-'),mergeOwner);
    assert.equal((await notes()).length,0);
    assert.equal((await merge()).written,2);
    assert.equal((await merge()).written,0);
    await load();
    await page.evaluate(()=>__folderTest.disk.restoreDiskLibrary());
    assert.deepEqual((await notes()).map(x=>x.value.note),['first','second']);
    assert.equal(await page.evaluate(id=>__folderTest.db.localGet(id,'english:entry:colliding').then(x=>x.progress),mergeOwner),71);
  });
  await check('legacy multipart backup appends to the active folder without replacing records',async()=>{
    const result=await page.evaluate(async owner=>{
      const {archive,db}=__folderTest,remote='synthetic-legacy-v2',parts=[];
      await db.localSet(remote,'notes:legacy-append',{text:'older backup'});
      for await(const volume of archive.exportLocalBackupParts(remote))parts.push(volume instanceof File?volume:new File([volume.blob],volume.filename));
      const first=await archive.mergeLocalArchive(owner,parts);
      const repeated=await archive.mergeLocalArchive(owner,parts);
      return {first,repeated,note:await db.localGet(owner,'notes:legacy-append')};
    },mergeOwner);
    assert.equal(result.first.written,1);assert.equal(result.repeated.written,0);assert.equal(result.note.text,'older backup');
  });

  await check('original single-file v1 backup can append without touching existing records',async()=>{
    const result=await page.evaluate(async owner=>{
      const {archive,db}=__folderTest,remote='synthetic-legacy-v1';
      await db.localSet(remote,'notes:legacy-v1',{text:'original backup format'});
      const zip=new File([await archive.exportLegacyLocalBackup(remote)],'legacy-v1.zip');
      return {summary:await archive.mergeLocalArchive(owner,[zip]),note:await db.localGet(owner,'notes:legacy-v1'),local:await db.localGet(owner,'english:entry:colliding')};
    },mergeOwner);
    assert.equal(result.summary.written,1);assert.equal(result.note.text,'original backup format');assert.equal(result.local.progress,71);
  });
  report('PASS');
}catch(e){report('FAIL',e.stack);throw e;}finally{await browser?.close();await new Promise(r=>server.close(r));}
