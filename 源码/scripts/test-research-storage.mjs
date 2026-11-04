import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import ts from 'typescript';
const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
const directory = path.resolve('.sites-runtime/research-storage-tests');
fs.mkdirSync(directory,{recursive:true});
const compiled = ts.transpileModule(fs.readFileSync('lib/research-storage.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}});
fs.writeFileSync(path.join(directory,'research-storage.mjs'),compiled.outputText);
const server = http.createServer((request,response) => {
  if (new URL(request.url,'http://localhost').pathname === '/research-storage.mjs') {
    response.setHeader('Content-Type','text/javascript');
    response.end(fs.readFileSync(path.join(directory,'research-storage.mjs')));
  } else response.end('<!doctype html><meta charset="UTF-8"><title>Research storage tests</title>');
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const browser = await chromium.launch({channel:process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge',headless:true});
try {
  const context = await browser.newContext(),page = await context.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.goto(origin);
  const imported = await page.evaluate(async() => {
    const storage = await import('/research-storage.mjs');
    const paper = await storage.importResearchPaper('account-A',new File(['%PDF-1.7\nresearch original\n%%EOF'],'paper.pdf',{type:'application/pdf'}));
    const blob = await storage.readResearchFile('account-A',paper.id);
    const note = {id:'note-one',page:3,quote:'A selected sentence.',content:'中文翻译与笔记',createdAt:123};
    await storage.updateResearchPaper('account-A',paper.id,{pageCount:10,page:3,title:'Custom title',notes:[note]});
    return {paper,bytes:await blob.text(),other:await storage.listResearchPapers('account-B'),note};
  });
  assert.match(imported.paper.id,/^pdf-[a-f0-9]{64}$/);
  assert.equal(imported.paper.page,1); assert.equal(imported.paper.pageCount,0);
  assert.equal(imported.bytes,'%PDF-1.7\nresearch original\n%%EOF'); assert.deepEqual(imported.other,[]);
  await page.reload();
  const duplicate = await page.evaluate(async id => {
    const storage = await import('/research-storage.mjs');
    const first = (await storage.listResearchPapers('account-A'))[0];
    const repeated = await storage.importResearchPaper('account-A',new File(['%PDF-1.7\nresearch original\n%%EOF'],'renamed.pdf'));
    const secondAccount = await storage.importResearchPaper('account-B',new File(['%PDF-1.7\nresearch original\n%%EOF'],'different-owner.pdf'));
    return {first,repeated,secondAccount,count:(await storage.listResearchPapers('account-A')).length,bytes:await (await storage.readResearchFile('account-A',id)).text()};
  },imported.paper.id);
  assert.equal(duplicate.first.title,'Custom title'); assert.equal(duplicate.first.page,3);
  assert.deepEqual(duplicate.first.notes,[imported.note]); assert.deepEqual(duplicate.repeated,duplicate.first);
  assert.equal(duplicate.count,1); assert.equal(duplicate.secondAccount.id,imported.paper.id);
  assert.equal(duplicate.secondAccount.page,1); assert.deepEqual(duplicate.secondAccount.notes,[]);
  const crossNotes = await page.evaluate(async ({id,legacyNote}) => {
    const storage = await import('/research-storage.mjs');
    const crossNote = {id:'cross-page-note',page:3,pages:[3,4],quote:'A sentence beginning on page 3 and continuing on page 4.',content:'跨页完整翻译',createdAt:124};
    await storage.updateResearchPaper('account-A',id,{notes:[legacyNote,crossNote]});
    return [legacyNote,crossNote];
  }, {id:imported.paper.id,legacyNote:imported.note});
  await page.reload();
  const reloadedNotes = await page.evaluate(async() => (await (await import('/research-storage.mjs')).listResearchPapers('account-A'))[0].notes);
  assert.deepEqual(reloadedNotes,crossNotes,'Legacy notes and all cross-page references survive reload unchanged');
  const badCrossNotes = await page.evaluate(async id => {
    const storage = await import('/research-storage.mjs');
    const errors = [];
    for (const pages of [[],[3,3],[4,3],[4,5],[3,11],[3,501],[3,4,5,6,7,8,9,10,11],[3,4.5],null]) {
      try {await storage.updateResearchPaper('account-A',id,{notes:[{id:'bad-cross',page:3,pages,quote:'quote',content:'note',createdAt:1}]});errors.push('');}
      catch(error) {errors.push(error.message);}
    }
    return {errors,notes:(await storage.listResearchPapers('account-A'))[0].notes};
  }, imported.paper.id);
  assert.ok(badCrossNotes.errors.every(Boolean),'Invalid or out-of-document cross-page references are rejected');
  assert.deepEqual(badCrossNotes.notes,crossNotes,'Rejected cross-page note updates preserve committed notes');
  const imageNotes = await page.evaluate(async ({id,legacyNote}) => {
    const storage = await import('/research-storage.mjs');
    const first = {x:.1,y:.2,width:.4,height:.3},second = {x:.55,y:.35,width:.3,height:.4},third = {x:.15,y:.65,width:.4,height:.2};
    const notes = [legacyNote,
      {id:'legacy-image',page:2,imageRegion:{...first},quote:'Original image',content:'兼容旧单图位置',createdAt:125},
      {id:'multi-image',page:2,pages:[2,4],imageSources:[{page:4,region:{...second}},{page:2,region:{...first}},{page:4,region:{...third}}],quote:'Three images on two pages',content:'跨页多图比较解读',createdAt:126},
      {id:'same-page-images',page:2,pages:[2],imageSources:[{page:2,region:{...first}},{page:2,region:{...third}}],quote:'Two images on the same page',content:'同页各自保留区域',createdAt:127},
      {id:'compatible-single-source',page:4,imageRegion:{...second},imageSources:[{page:4,region:{...second}}],quote:'One image with both source representations',content:'单图兼容两个来源字段',createdAt:128},
    ];
    const expected = structuredClone(notes), writing = storage.updateResearchPaper('account-A',id,{notes});
    // Mutating the caller's arrays and nested rectangles after the call must
    // not change what the pending atomic transaction eventually commits.
    notes[2].imageSources[0].region.x=.99;notes[2].imageSources.push({page:9,region:first});notes[2].pages.push(9);
    notes[1].imageRegion.x=.99;
    await writing;
    return expected;
  },{id:imported.paper.id,legacyNote:imported.note});
  await page.reload();
  assert.deepEqual(await page.evaluate(async()=>(await(await import('/research-storage.mjs')).listResearchPapers('account-A'))[0].notes),imageNotes,'Legacy, single-image and three-image cross-page source rectangles survive reload without caller mutation');
  assert.notDeepEqual(imageNotes[2].imageSources[0].region,imageNotes[2].imageSources[1].region,'Different pages must retain independent source rectangles');
  const invalidImages = await page.evaluate(async id => {
    const storage=await import('/research-storage.mjs'),a={x:.1,y:.2,width:.4,height:.3},b={x:.5,y:.6,width:.3,height:.2};
    const base={id:'bad-image',page:2,quote:'Image evidence',content:'Do not commit invalid source',createdAt:1};
    const source=(page,region=a)=>({page,region});
    const invalid=[
      {imageSources:[]},{imageSources:null},{imageSources:{}},
      {imageSources:[source(2),source(3),source(4),source(5)]},
      {imageSources:[source(2),source(2)]},
      {imageSources:[source(2),source(2,{...a,x:a.x+.000000001})]},
      {imageSources:[source(0)]},{imageSources:[source(501)]},{imageSources:[source(2.5)]},
      {imageSources:[{page:2}]},{imageSources:[null]},
      ...[{...a,x:-.1},{...a,y:-.1},{...a,width:0},{...a,height:0},{...a,x:NaN},{...a,y:Infinity},{...a,width:1},{...a,height:1}].map(region=>({imageSources:[source(2,region)]})),
      {imageSources:[source(2),source(4,b)]},
      {pages:[2,3],imageSources:[source(2),source(4,b)]},
      {pages:[2,3,4],imageSources:[source(2),source(4,b)]},
      {page:4,pages:[4],imageSources:[source(2)]},
      {pages:[2,11],imageSources:[source(2),source(11,b)]},
      {pages:[2,4],imageRegion:a,imageSources:[source(2),source(4,b)]},
      {pages:[2],imageRegion:a,imageSources:[source(2),source(2,b)]},
      {imageRegion:b,imageSources:[source(2,a)]},
      {page:501},
    ];
    const errors=[];
    for(const patch of invalid){try{await storage.updateResearchPaper('account-A',id,{notes:[{...base,...patch}]});errors.push('');}catch(error){errors.push(error.message);}}
    return {errors,notes:(await storage.listResearchPapers('account-A'))[0].notes};
  },imported.paper.id);
  assert.ok(invalidImages.errors.every(Boolean),'Invalid image counts, regions, duplicates, page summaries and ambiguous legacy rectangles are rejected');
  assert.deepEqual(invalidImages.notes,imageNotes,'An invalid image-source update cannot replace the last committed notes');
  const corruptedSources = await page.evaluate(async id => {
    const storage=await import('/research-storage.mjs');
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('transight-research',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    let preserved;
    await new Promise((resolve,reject)=>{const tx=db.transaction('papers','readwrite'),store=tx.objectStore('papers'),read=store.get(['account-A',id]);read.onsuccess=()=>{preserved=structuredClone(read.result);const corrupt=structuredClone(read.result);corrupt.notes.find(note=>note.id==='multi-image').imageSources[0].page=501;store.put(corrupt);};tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
    let message='';try{await storage.listResearchPapers('account-A');}catch(error){message=error.message;}
    // A malformed read must be reported, never silently repaired or deleted.
    const originalPreserved=await new Promise(resolve=>{const tx=db.transaction('papers'),read=tx.objectStore('papers').get(['account-A',id]);read.onsuccess=()=>resolve(read.result.notes.find(note=>note.id==='multi-image').imageSources[0].page===501);});
    await new Promise((resolve,reject)=>{const tx=db.transaction('papers','readwrite');tx.objectStore('papers').put(preserved);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();
    return {message,originalPreserved};
  },imported.paper.id);
  assert.match(corruptedSources.message,/原文件仍保留/);assert.equal(corruptedSources.originalPreserved,true,'Read validation must preserve malformed original records for recovery');
  const otherTab = await context.newPage(); await otherTab.goto(origin);
  await Promise.all([
    page.evaluate(async id => {const storage = await import('/research-storage.mjs');for(let n=0;n<12;n++) await storage.updateResearchPaper('account-A',id,{page:4+n%6});},imported.paper.id),
    otherTab.evaluate(async id => {const storage = await import('/research-storage.mjs');for(let n=0;n<12;n++) await storage.updateResearchPaper('account-A',id,{notes:[{id:'concurrent',page:2,quote:'Evidence',content:'Concurrent note '+n,createdAt:456}]});},imported.paper.id),
  ]);
  const concurrent = await page.evaluate(async() => (await (await import('/research-storage.mjs')).listResearchPapers('account-A'))[0]);
  assert.equal(concurrent.page,9); assert.equal(concurrent.notes[0].content,'Concurrent note 11');
  const validation = await page.evaluate(async id => {
    const storage = await import('/research-storage.mjs');
    const rejected = async fn => {try {await fn();return '';}catch(error){return error.message;}};
    const emptyOwner = [];
    for (const fn of [() => storage.listResearchPapers(''),() => storage.importResearchPaper('',new File(['%PDF-1.7'],'x.pdf')),() => storage.readResearchFile('',id),() => storage.updateResearchPaper('',id,{page:2}),() => storage.deleteResearchPaper('',id)]) emptyOwner.push(await rejected(fn));
    const large = new File(['%PDF-1.7'],'large.pdf'); Object.defineProperty(large,'size',{value:60*1024*1024+1});
    const errors = [
      await rejected(() => storage.importResearchPaper('account-A',new File([],'empty.pdf'))),
      await rejected(() => storage.importResearchPaper('account-A',new File(['Not a PDF'],'invalid.pdf'))),
      await rejected(() => storage.importResearchPaper('account-A',new File(['x'.repeat(1024)+'%PDF-1.7'],'late.pdf'))),
      await rejected(() => storage.importResearchPaper('account-A',large)),
      await rejected(() => storage.updateResearchPaper('account-A',id,{page:0})),
      await rejected(() => storage.updateResearchPaper('account-A',id,{pageCount:-1})),
      await rejected(() => storage.updateResearchPaper('account-A',id,{title:' '})),
      await rejected(() => storage.updateResearchPaper('account-A',id,{notes:[{id:'x',page:11,quote:'q',content:'c',createdAt:1}]})),
      await rejected(() => storage.readResearchFile('account-C',id)),
      await rejected(() => storage.updateResearchPaper('account-C',id,{page:2})),
    ];
    const padded = await storage.importResearchPaper('padded',new File(['\u0000'.repeat(100)+'%PDF-1.7\nvalid'],'padded.pdf'));
    return {emptyOwner,errors,padded:!!padded.id,unchanged:(await storage.listResearchPapers('account-A'))[0].page};
  },imported.paper.id);
  assert.ok(validation.emptyOwner.every(Boolean));assert.ok(validation.errors.every(Boolean));assert.equal(validation.padded,true);assert.equal(validation.unchanged,9);
  const failure = await page.evaluate(async() => {
    const storage = await import('/research-storage.mjs');
    const originalPut = IDBObjectStore.prototype.put;
    let message = '',requestSucceeded = false;
    IDBObjectStore.prototype.put = function(...args) {
      const request = originalPut.apply(this,args);
      if (this.name === 'files') request.addEventListener('success',() => {requestSucceeded = true;this.transaction.abort();});
      return request;
    };
    try {await storage.importResearchPaper('aborted',new File(['%PDF-1.7\nabort'],'abort.pdf'));}
    catch(error) {message = error.message;}
    finally {IDBObjectStore.prototype.put = originalPut;}
    const rolledBack = await storage.listResearchPapers('aborted');
    let quota = '';
    IDBObjectStore.prototype.put = function(...args) {
      if (this.name === 'files') throw new DOMException('full','QuotaExceededError');
      return originalPut.apply(this,args);
    };
    try {await storage.importResearchPaper('quota',new File(['%PDF-1.7\nquota'],'quota.pdf'));}
    catch(error) {quota = error.message;}
    finally {IDBObjectStore.prototype.put = originalPut;}
    return {requestSucceeded,message,rolledBack,quota,quotaRows:await storage.listResearchPapers('quota')};
  });
  assert.equal(failure.requestSucceeded,true);assert.ok(failure.message);assert.deepEqual(failure.rolledBack,[]);
  assert.match(failure.quota,/存储空间不足/);assert.deepEqual(failure.quotaRows,[]);
  const recovery = await page.evaluate(async id => {
    const storage = await import('/research-storage.mjs');
    const open = () => new Promise((resolve,reject) => {const request = indexedDB.open('transight-research',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    const db = await open();
    await new Promise((resolve,reject) => {const tx = db.transaction('files','readwrite');tx.objectStore('files').delete(['account-A',id]);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();
    let missing='';try{await storage.readResearchFile('account-A',id);}catch(error){missing=error.message;}
    const repaired = await storage.importResearchPaper('account-A',new File(['%PDF-1.7\nresearch original\n%%EOF'],'replacement.pdf'));
    const recovered = await (await storage.readResearchFile('account-A',id)).text();
    const check = await open();
    await new Promise((resolve,reject) => {const tx=check.transaction('papers','readwrite'),store=tx.objectStore('papers'),request=store.get(['account-B',id]);request.onsuccess=()=>store.put({...request.result,schema:99});tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});check.close();
    let future='';try{await storage.listResearchPapers('account-B');}catch(error){future=error.message;}
    const verify=await open();const preserved=await new Promise(resolve=>{const tx=verify.transaction(['papers','files']),request=tx.objectStore('papers').get(['account-B',id]);request.onsuccess=()=>resolve(request.result.schema);});verify.close();
    return {missing,repaired,recovered,future,preserved};
  },imported.paper.id);
  assert.match(recovery.missing,/重新导入/);assert.equal(recovery.repaired.page,9);assert.equal(recovery.repaired.notes[0].content,'Concurrent note 11');
  assert.equal(recovery.recovered,imported.bytes);assert.match(recovery.future,/原文件仍保留/);assert.equal(recovery.preserved,99);
  const deletion = await page.evaluate(async id => {
    const storage=await import('/research-storage.mjs');
    // The other account's future-schema record remains intact when A removes its copy.
    await storage.deleteResearchPaper('account-A',id);
    const open=await new Promise(resolve=>{const request=indexedDB.open('transight-research',1);request.onsuccess=()=>resolve(request.result);});
    const get=(name,owner)=>new Promise(resolve=>{const tx=open.transaction(name),request=tx.objectStore(name).get([owner,id]);request.onsuccess=()=>resolve(request.result);});
    const aFile=await get('files','account-A'),bFile=await get('files','account-B'),bPaper=await get('papers','account-B');open.close();
    return {a:await storage.listResearchPapers('account-A'),aFile:!!aFile,bFile:!!bFile,bSchema:bPaper.schema};
  },imported.paper.id);
  assert.deepEqual(deletion,{a:[],aFile:false,bFile:true,bSchema:99});
  const metadata = await page.evaluate(async()=>{
    const storage=await import('/research-storage.mjs'),one=await storage.importResearchPaper('metadata',new File(['%PDF-1.7\none'],'one.pdf')),two=await storage.importResearchPaper('metadata',new File(['%PDF-1.7\ntwo'],'two.pdf'));
    await storage.updateResearchPaper('metadata',one.id,{lastOpenedAt:200,userTitle:'用户显示标题',pageCount:5,zoom:'page',relativeTop:.37});
    await storage.updateResearchPaper('metadata',two.id,{lastOpenedAt:100});
    await storage.updateResearchPaper('metadata',two.id,{notes:[{id:'later-note',page:1,quote:'quote',content:'note',createdAt:300}]});
    await storage.updateResearchPaper('metadata',one.id,{extractedTitle:'PDF 元数据标题'});
    const before=await storage.listResearchPapers('metadata');await storage.importResearchPaper('metadata',new File(['%PDF-1.7\none'],'renamed.pdf'));const repeated=(await storage.listResearchPapers('metadata'))[0];
    await storage.deleteResearchPaper('metadata',one.id);let late='';try{await storage.updateResearchPaper('metadata',one.id,{page:2});}catch(error){late=error.message;}
    return {before,repeated,late,remaining:await storage.listResearchPapers('metadata')};
  });
  assert.equal(metadata.before[0].title,'用户显示标题');assert.equal(metadata.repeated.title,'用户显示标题');assert.equal(metadata.before[0].lastOpenedAt,200);assert.equal(metadata.before[1].lastOpenedAt,100);assert.equal(metadata.repeated.zoom,'page');assert.equal(metadata.repeated.relativeTop,.37);assert.ok(metadata.late);assert.equal(metadata.remaining.length,1);
  await page.reload();
  assert.deepEqual(await page.evaluate(async() => (await import('/research-storage.mjs')).listResearchPapers('account-A')),[]);
  console.log(JSON.stringify({passed:true,checks:'real Edge IndexedDB: PDF Blob and metadata persistence across refresh; content-hash deduplication retaining title, notes and page; account isolation; cross-page notes and multi-image source rectangles retained with legacy compatibility, deep-clone isolation and complete page/region validation; malformed source reads preserve original records; two-tab atomic page/note updates; empty account, PDF header and size validation; request-success followed by transaction-abort rollback; quota failure rollback; missing-original repair; future-schema preservation; atomic account-scoped delete'}));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
