// A synthetic archive and an isolated browser profile exercise the same disk merge as native.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'vite';

const app = path.resolve(import.meta.dirname, '..');
const source = path.resolve(app, '..');
const fixture = 'virtual:starter-library';
const verificationPath = process.env.DAGUAN_VERIFY_STARTER_ARCHIVE;
const publicEdition = process.argv.includes('--public');
const edition = publicEdition ? 'zhidu-public-starter-v1' : 'zhidu-starter-v1';
const receipt = 'edition:installed:' + edition;
const code = `
import * as storage from '@reader/lib/local-data/database';
import * as disk from '@reader/lib/local-data/disk-library';
import {saveLocalBook,getLocalBook,listLocalBooks} from '@reader/lib/local-data/library';
import {saveLocalChineseBook} from '@reader/lib/local-data/chinese';
import {writeLocalArchive} from '@reader/lib/local-data/backup-archive';
import {prepareStarterLibrary} from './src/starter-library';
import {lookupPreparedReading,prepareBookPreprocessing} from '@reader/lib/local-assist/preprocessing';
import {PREPROCESS_VERSION} from '@reader/lib/local-assist/preprocessing-core';
import {loadLocalChineseBook,listLocalChineseBooks} from '@reader/lib/local-data/chinese';
import {researchGuideSchema} from '@reader/lib/research-guide';

const en = {id: 'starter-en', title: 'Synthetic English', author: 'Fixture', format: 'TXT',
  chapters: [{id: 'chapter-1', title: 'Chapter', paragraphs: ['Synthetic first paragraph.', 'Second paragraph.']}]};
const zh = {...en, id: 'starter-zh', title: '合成中文', chapters: [{id: 'chapter-1', title: '第一章', paragraphs: ['合成测试正文。']}]};
const sourceId = 'starter-synthetic-source';
const parentFolder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('fixture', {create:true});
const granted = new Map();
let chosenFolder;
disk.installDiskLibraryProvider({
  chooseFolder: () => chosenFolder || parentFolder(), rememberFolder: async (id, f) => granted.set(id,f), restoreFolder: async id => granted.get(id),
});
async function buildZip() {
  await saveLocalBook(sourceId,en,new Blob(['synthetic english text']));
  await saveLocalChineseBook(sourceId,zh,new Blob(['合成中文正文']));
  const pdf = new Blob(['%PDF-1.4 synthetic paper'],{type:'application/pdf'});
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',await pdf.arrayBuffer()));
  const id = 'pdf-' + Array.from(digest, v => v.toString(16).padStart(2,'0')).join('');
  const paper = {id, name: 'synthetic.pdf', title: 'Synthetic paper', size: pdf.size, pageCount:1, page:1,
    createdAt:1,updatedAt:1,revision:1,notes:[],highlights:[],noteVersions:{},highlightVersions:{}};
  await storage.localSet(sourceId,'research:paper:'+id,paper);
  await storage.localSet(sourceId,'research:file:'+id,pdf);
  await storage.localSet(sourceId,'research:guide:'+id,{version:1,pageCount:1,figures:[],scannedPages:[1],hasText:true,overview:null});
  for (const [shelf,book] of [['english',await getLocalBook(sourceId,en.id)],['chinese',(await loadLocalChineseBook(sourceId,zh.id)).book]]) {
    const {batches,revision}=await prepareBookPreprocessing(book);
    const spec=PREPROCESS_VERSION;
    await storage.localSet(sourceId,'preprocess:task:'+shelf+':'+book.id, {bookId:book.id,shelf,title:book.title,
      status:'completed',revision,spec,completed:batches.length,total:batches.length,input:0,output:0,reserved:0,connection:'',updatedAt:1});
    for(const batch of batches){
      const scenes=[{id:'synthetic-scene-'+batch.id,batchId:batch.id,revision,summary:'A synthetic scene for the fixture.',status:'explicit',
        sources:batch.sources,sourceIds:batch.sources.map(s=>s.id),quotes:[],entities:[],events:[],keywords:[],locations:[],provenanceMaxAnchor:batch.maxAnchor}];
      await storage.localSet(sourceId,'preprocess:batch:'+revision+':'+spec+':'+batch.id,{revision,scenes,status:'complete',completedAt:1,input:0,output:0});
    }
  }
  const chunks = [];
  await writeLocalArchive(sourceId,new WritableStream({write(bytes){chunks.push(bytes);}}));
  return {id, bytes:[...new Uint8Array(await new Blob(chunks).arrayBuffer())]};
}
async function open(displayName) {
  return (await disk.selectDiskLibrary('create',undefined,displayName)).id;
}
async function reopen(id) {
  chosenFolder=granted.get(id);
  try {return (await disk.selectDiskLibrary('open')).id;} finally {chosenFolder=undefined;}
}
async function install(id) {
  const first=prepareStarterLibrary(id,()=>{}),second=prepareStarterLibrary(id,()=>{});
  try { if (first.promise!==second.promise) throw new Error('Two concurrent imports'); await Promise.all([first.promise,second.promise]); }
  finally {first.unsubscribe();second.unsubscribe();}
}
async function existing(owner) {
  await saveLocalBook(owner,en);
  const key='english:entry:'+en.id;
  await storage.localSet(owner,key,{...await storage.localGet(owner,key),progress:0.74});
  await storage.localSet(owner,'notes:mine',{title:'untouched'});
}
window.fixture = {storage,disk,open,reopen,buildZip,install,existing};
window.fixture.inspectContents=async owner=>{
  const books=[];
  for(const shelf of ['english','chinese']){
    const entries=shelf==='english'?await listLocalBooks(owner):await listLocalChineseBooks(owner);
    for(const {id} of entries){
      const book=shelf==='english'?await getLocalBook(owner,id):(await loadLocalChineseBook(owner,id)).book;
      const prepared=await lookupPreparedReading(owner,book,'解读这本书的主题与人物变化',undefined,shelf,true);
      const {scope,availableScenes,notes}=prepared?.context||{};
      books.push({shelf,title:book.title,chapters:book.chapters.length,scope,availableScenes,notes:notes?.length||0,
        sources:prepared?.sources?.length||0});
    }
  }
  const papers=[];
  for(const {value:paper} of await storage.localList(owner,'research:paper:')){
    const guide=researchGuideSchema.parse(await storage.localGet(owner,'research:guide:'+paper.id));
    const file=await storage.localGet(owner,'research:file:'+paper.id);
    papers.push({title:paper.title,pages:paper.pageCount,pdfBytes:file?.size,scanned:guide.scannedPages.length,
      evidence:guide.pageEvidence?.length,overview:!!guide.overview,figures:guide.figures.map(row=>({label:row.label,page:row.page,thumbnail:!!row.thumbnail}))});
  }
  return {books,papers};
};
`;
const result = await build({
  mode:publicEdition?'zhidu-public':'zhidu',configFile:false,root:app,publicDir:false,logLevel:'error',resolve:{alias:[{find:'@reader',replacement:source},{find:'@',replacement:source}]},
  plugins:[{name:'starter-test-entry',resolveId(id) {
    if (id===fixture) return '\0'+fixture;
    if (id==='./src/starter-library') return path.join(app,'src/starter-library.ts');
  },load(id) { if(id==='\0'+fixture)return code; }}],
  build:{write:false,minify:false,rollupOptions:{input:fixture,output:{format:'iife'}}},
});
const js=result.output.find(x=>x.type==='chunk' && x.isEntry).code;
const otherFiles=new Map(result.output.map(asset=>['/'+asset.fileName,asset]));
let archive=Buffer.from('broken archive'),reads=0;
const server=http.createServer((req,res)=>{
  if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript; charset=utf-8');res.end(js);}
  else if(req.url==='/starter/library.zip'){reads++;res.setHeader('content-type','application/zip');res.end(archive);}
  else if(otherFiles.has(req.url)){
    const asset=otherFiles.get(req.url);
    res.setHeader('content-type',req.url.endsWith('.js')?'application/javascript; charset=utf-8':'application/octet-stream');
    res.end(asset.type==='asset'?asset.source:asset.code);
  }
  else{res.setHeader('content-type','text/html; charset=utf-8');res.end('<!doctype html><script src="/fixture.js"></script>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const library=process.env.PLAYWRIGHT_MODULE || path.join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
let browser;
try {
  const {chromium}=await import(pathToFileURL(library).href);
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  const {id:paper,bytes}=await page.evaluate(()=>fixture.buildZip());
  const owner=await page.evaluate(()=>fixture.open('first'));
  await page.evaluate(owner=>fixture.existing(owner),owner);
  await assert.rejects(page.evaluate(owner=>fixture.install(owner),owner));
  assert.equal(reads,1);
  const get=(owner,key)=>page.evaluate(async ([id,k])=> (await fixture.storage.localGet(id,k))??null,[owner,key]);
  assert.equal(await get(owner,receipt),null);
  assert.equal(await get(owner,'chinese:entry:starter-zh'),null);
  archive=Buffer.from(bytes);
  await assert.rejects(page.evaluate(async owner=>{
    const records=fixture.disk.diskRecords(owner);
    const merge=records.merge;
    records.merge=(plan,publish)=>merge.call(records,async (source,stage)=>{
      let staged=0;
      return plan(source,async (key,value)=>{
        await stage(key,value);
        if (++staged===2) throw new Error('synthetic storage interruption');
      });
    },publish);
    try {await fixture.install(owner);} finally {records.merge=merge;}
  },owner),/synthetic storage interruption/);
  assert.equal(await get(owner,receipt),null);
  assert.equal(await get(owner,'chinese:entry:starter-zh'),null);
  await page.evaluate(owner=>fixture.install(owner),owner);
  assert.equal(reads,3);
  assert.equal((await get(owner,'english:entry:starter-en')).progress,0.74);
  assert.equal((await get(owner,'notes:mine')).title,'untouched');
  assert.equal((await get(owner,'chinese:entry:starter-zh')).title,'合成中文');
  assert.equal((await get(owner,'research:paper:'+paper)).name,'synthetic.pdf');
  assert.equal((await get(owner,'research:guide:'+paper)).scannedPages[0],1);
  assert.equal((await get(owner,'preprocess:task:english:starter-en')).status,'completed');
  assert.equal((await get(owner,'preprocess:task:chinese:starter-zh')).status,'completed');
  const files=await page.evaluate(async ([owner,paper])=>Promise.all(['english:file:starter-en','chinese:file:starter-zh','research:file:'+paper]
    .map(async key=>(await fixture.storage.localGet(owner,key)).text())),[owner,paper]);
  assert.deepEqual(files,['synthetic english text','合成中文正文','%PDF-1.4 synthetic paper']);
  const verified=await page.evaluate(owner=>fixture.inspectContents(owner),owner);
  assert.equal(verified.books.length,2);
  assert.ok(verified.books.every(book=>book.scope==='全书' && book.notes===1 && book.sources>0));
  assert.equal(await get(owner,receipt),true);
  await page.evaluate(async ([owner,edition])=>{
    await fixture.storage.localDelete(owner,'chinese:entry:starter-zh');
    localStorage.setItem('daguan.'+edition,owner); // Simulate loss of the final preference write.
    await fixture.reopen(owner);
  },[owner,edition]);
  await page.evaluate(owner=>fixture.install(owner),owner);
  assert.equal(reads,3);
  assert.equal(await get(owner,'chinese:entry:starter-zh'),null);
  const second=await page.evaluate(()=>fixture.open('second'));
  await page.evaluate(owner=>fixture.install(owner),second);
  assert.equal(await get(second,'english:entry:starter-en'),null);
  assert.equal(reads,3);
  console.log('PASS: three shelves, original files and guides; atomic failure/retry; existing progress; single fetch per attempt; persisted deletions; second library untouched.');
  if(publicEdition){
    const upgrade=await browser.newPage();
    await upgrade.goto('http://127.0.0.1:'+server.address().port);
    const old=await upgrade.evaluate(async ()=>{
      const owner=await fixture.open('existing');
      await fixture.existing(owner);
      await fixture.storage.localSet(owner,'edition:installed:zhidu-starter-v1',true);
      localStorage.setItem('daguan.zhidu-starter-v1','done:'+owner);
      await fixture.reopen(owner);
      await fixture.install(owner);
      return owner;
    });
    assert.equal(reads,3);
    const previous=await upgrade.evaluate(async owner=>({
      progress:(await fixture.storage.localGet(owner,'english:entry:starter-en')).progress,
      note:(await fixture.storage.localGet(owner,'notes:mine')).title,
      restored:!!await fixture.storage.localGet(owner,'chinese:entry:starter-zh'),
      seeded:!!await fixture.storage.localGet(owner,'edition:installed:zhidu-public-starter-v1'),
    }),old);
    assert.deepEqual(previous,{progress:0.74,note:'untouched',restored:false,seeded:false});
    const fresh=await upgrade.evaluate(async ()=>{
      const id=await fixture.open('new-edition');await fixture.install(id);return id;
    });
    assert.equal(reads,4);
    assert.equal(await upgrade.evaluate(async id=>!!await fixture.storage.localGet(id,'chinese:entry:starter-zh'),fresh),true);
    await upgrade.close();
    console.log('PASS: public upgrade preserves prior library and deletions; explicitly creating a fresh library installs the public corpus.');
  }
  if(verificationPath){
    archive=readFileSync(verificationPath);
    const release=await browser.newPage();
    await release.goto('http://127.0.0.1:'+server.address().port);
    const owner=await release.evaluate(()=>fixture.open('release-validation'));
    await release.evaluate(owner=>fixture.install(owner),owner);
    const metadata=await release.evaluate(owner=>fixture.inspectContents(owner),owner);
    console.log('Starter archive read through native shelf and question preparation APIs',JSON.stringify(metadata));
    assert.ok(metadata.books.some(book=>book.shelf==='english'));
    for(const book of metadata.books){
      assert.equal(book.scope,'全书',book.title);
      assert.ok(book.availableScenes>0 && book.notes>0 && book.sources>0,book.title);
    }
    assert.ok(metadata.papers.length);
    for(const paper of metadata.papers){
      assert.ok(paper.pdfBytes>0);
      assert.equal(paper.scanned,paper.pages);assert.equal(paper.evidence,paper.pages);assert.ok(paper.overview);
    }
  }
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
