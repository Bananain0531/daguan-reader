import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app = path.resolve(import.meta.dirname, '..');
const server = await createServer({root:app, configFile:path.join(app,'vite.config.ts'), server:{host:'127.0.0.1', port:0, hmr:false}});
let browser;
try {
  await server.listen();
  const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser = await chromium.launch({channel:'msedge', headless:true, executablePath:process.env.EDGE_EXECUTABLE});
  const context = await browser.newContext(), page = await context.newPage();
  await page.route('**/index-test', route => route.fulfill({contentType:'text/html', body:'<!doctype html><title>Records</title>'}));
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  await page.goto(origin + '/index-test');
  async function loadModules() {
    await page.evaluate(async root => {
      const lib = '/@fs/' + root + '/lib/local-data/';
      const db = await import(lib+'database.ts'), disk = await import(lib+'disk-library.ts'), records = await import(lib+'reading-record-index.ts');
      const parent = await navigator.storage.getDirectory();
      const name = sessionStorage.getItem('fixture');
      if (!name) {
        const staged = await disk.prepareDiskLibraryImport(parent);
        await staged.activate();
        sessionStorage.setItem('fixture', staged.name);
      } else {
        const folder = await parent.getDirectoryHandle(name);
        disk.installDiskLibraryProvider({chooseFolder:async()=>folder, rememberFolder:async()=>{}, restoreFolder:async()=>folder});
        await disk.selectDiskLibrary('open');
      }
      const owner = disk.getDiskLibraryState().id, raw = disk.diskRecords(owner);
      const calls = {get:[], list:[], listRevisions:[]};
      for (const method of Object.keys(calls)) {
        const original = raw[method].bind(raw);
        raw[method] = (...args) => {calls[method].push(args[0]); return original(...args);};
      }
      window.fixture = {db, records, owner, raw, calls};
    }, path.resolve(app,'..').replaceAll('\\','/'));
  }
  await loadModules();
  await page.evaluate(async () => {
    const {db, owner} = fixture;
    for (let i=0; i<48; i++) {
      const id = 'book-'+i;
      const annotations = Array.from({length:80}, (_, n) => ({
        id:'n-'+n, kind:'note', note:'private-body-sentinel-'+n, position:{chapter:0,paragraph:0,offset:0}, updatedAt:i*100+n,
      }));
      await db.localSet(owner,'english:entry:'+id,{id,title:'Title '+i});
      await db.localSet(owner,'english:annotations:'+id,{bookId:id,annotations});
    }
  });
  async function open() {
    const started = performance.now();
    await page.evaluate(() => {
      fixture.index = fixture.records.readingRecordIndex(fixture.owner);
      fixture.stop = fixture.index.observe('english');
    });
    await page.waitForFunction(() => fixture.index.view('english','','').groups.length===48);
    return performance.now() - started;
  }
  const first = await open();
  const sourceLists = await page.evaluate(()=>fixture.calls.list.slice().sort());
  assert.deepEqual(sourceLists,['english:annotations:','english:entry:']);
  await page.waitForFunction(async () => {
    const db = await new Promise(resolve=>{const r=indexedDB.open('daguan-record-summaries-v1');r.onsuccess=()=>resolve(r.result);});
    const rows = await new Promise(resolve=>{const r=db.transaction('shelves').objectStore('shelves').get([fixture.owner,'english']);r.onsuccess=()=>resolve(r.result);});
    db.close();
    return rows?.length===48 && !JSON.stringify(rows).includes('private-body-sentinel');
  });
  await page.reload();
  await loadModules();
  const restart = await open();
  assert.deepEqual(await page.evaluate(()=>fixture.calls.list),[]);
  assert.deepEqual(await page.evaluate(()=>fixture.calls.get),[]);
  const warm = await page.evaluate(()=>{
    const times=[];
    for(let i=0;i<30;i++){
      fixture.stop();
      const started=performance.now();
      fixture.stop=fixture.index.observe('english');
      const view=fixture.index.view('english','笔记','none');
      if(view.pending||view.groups.length!==48||view.groups[0].stat.count!==80)throw Error('warm list unavailable');
      times.push(performance.now()-started);
    }
    return times.sort((a,b)=>a-b)[28];
  });
  // Let the background revision checks finish before measuring isolated mutations.
  await page.waitForFunction(()=>fixture.index.snapshot()>=2);
  await page.evaluate(async()=>{
    const {db,owner}=fixture;
    const book=fixture.index.view('english','','').groups[0].book;
    await fixture.records.readingRecordDetails(owner,book);
    if(!fixture.records.cachedRecordDetails(book)?.length)throw Error('detail cache missing');
    fixture.calls.get.length=0;fixture.calls.list.length=0;
    await db.localMutate(owner,'english:annotations:book-47',source=>({...source,annotations:source.annotations.slice(0,10)}));
  });
  await page.waitForFunction(()=>fixture.index.view('english','','').groups.find(g=>g.book.id==='book-47')?.stat.count===10);
  const edited = await page.evaluate(()=>({get:[...new Set(fixture.calls.get)].sort(),list:fixture.calls.list}));
  assert.deepEqual(edited.get,['english:annotations:book-47','english:entry:book-47']);
  assert.deepEqual(edited.list,[]);
  // Raw writes model a different process which does not dispatch a browser change event.
  await page.evaluate(async()=>{
    await fixture.raw.mutate('english:annotations:book-46',s=>({...s,annotations:s.annotations.slice(0,4)}));
    await fixture.raw.mutate('english:entry:book-45',()=>undefined);
    window.dispatchEvent(new Event('focus'));
  });
  await page.waitForFunction(()=>{const view=fixture.index.view('english','','');return view.groups.length===47&&view.groups.find(g=>g.book.id==='book-46')?.stat.count===4;});
  await page.evaluate(async()=>{
    await fixture.raw.mutate('english:entry:book-45',()=>({id:'book-45',title:'Restored book'}));
    fixture.db.announceLocalArchiveMerge(fixture.owner);
  });
  await page.waitForFunction(()=>fixture.index.view('english','','').groups.some(g=>g.book.title==='Restored book'&&g.stat.count===80));
  console.log(JSON.stringify({fixture:'48 titles / 3,840 notes, Edge isolated folder',firstBuildMs:Math.round(first),verifiedRestartMs:Math.round(restart),warmIndexP95Ms:warm,restartSourceValueReads:0,readingOneEditedBook:edited.get.length,externalDeletionAndRestore:'pass'}));
} finally {await browser?.close(); await server.close();}
