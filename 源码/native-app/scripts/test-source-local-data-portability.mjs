// Source UI portability with two exclusively test-owned persistent Edge profiles.
// Shared production modules are injected only for synthetic seeding and assertions.
// UI export deliberately exercises the browser-download capability fallback;
// file chooser automation supplies test ZIPs, never Windows native dialogs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {makeMobi} from '../../scripts/fixtures/kindle-fixture.mjs';
import {createServer} from 'vite';
import {buildLocalDataFixture,attachLocalDataFixture} from './test-native-local-data-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'test-results/source-local-data-portability');
fs.mkdirSync(out,{recursive:true});
let origin=process.env.TRANSIGHT_NATIVE_TEST_ORIGIN;
const checks=[],errors=[],contexts=new Set();let fixture,chromium,server,apiRequests=0;
const scope='Desktop and touch-phone source UI, two fresh test-owned persistent Edge profiles, actual IndexedDB/OPFS, UI download fallback and HTML file chooser ZIP import. Synthetic module injection seeds/asserts only. No installed-App, Windows native dialogs, real accounts, AI, payment, SDK or database.';
const report=extra=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'RUNNING',scope,checks,apiRequests,pageErrors:errors,...extra},null,2)+'\n');
const checked=(name,evidence={})=>{checks.push({name,status:'PASS',evidence});report({});console.log('PASS '+name);};
report({});
async function launch(profile,mobile=false){
 const context=await chromium.launchPersistentContext(profile,{channel:'msedge',headless:true,acceptDownloads:true,hasTouch:mobile,isMobile:mobile,viewport:mobile?{width:390,height:844}:{width:1366,height:900}});contexts.add(context);
 await context.addInitScript(()=>{
  localStorage.setItem('transight:library-guide-seen','1');
  if(!localStorage.getItem('transight.open.library-selection'))localStorage.setItem('transight.open.library-selection','local-default');
  // Deterministically select the supported no-picker browser-download branch.
  Object.defineProperty(window,'showSaveFilePicker',{value:undefined,configurable:true});
 });
 await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.pathname.startsWith('/api/')){apiRequests++;return route.fulfill({status:503,json:{error:'Synthetic source portability test: no real service'}});}if(/^https?:$/.test(u.protocol)&&u.origin!==origin)return route.abort();return route.continue();});
 const page=context.pages()[0]||await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(mobile=>document.documentElement.hasAttribute('data-mobile-layout')===mobile,mobile);await attachLocalDataFixture(page,fixture);
 return {context,page};
}
async function close(runtime){await runtime.context.close();contexts.delete(runtime.context);}
async function enter(page){
 await page.locator('.reader-app-header').waitFor({state:'attached'});
}
async function manager(page){
 await enter(page);
 if(!await page.locator('.local-data-sheet').isVisible().catch(()=>false)){
  if(await page.locator('html[data-mobile-layout]').count()){
   await page.getByRole('button',{name:'设置',exact:true}).click();
   await page.getByRole('button',{name:'本机资料与备份',exact:true}).click();
  }else{
   await page.getByRole('button',{name:'更多操作',exact:true}).click();
   await page.getByRole('menuitem',{name:'本机资料与备份',exact:true}).click();
  }
 }
 await page.locator('.local-data-sheet').waitFor();
}
async function exportUI(page,name){
 await manager(page);
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出全部资料',exact:true}).click()]);
 const file=path.join(out,name);await download.saveAs(file);assert.equal(await download.failure(),null);
 return {file,bytes:fs.statSync(file).size,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
}
async function choose(page,file){
 const pending=page.waitForEvent('filechooser');await page.getByRole('button',{name:'导入资料包',exact:true}).click();await(await pending).setFiles(file);
}
async function restoreUI(page,file){
 const previous=await page.evaluate(()=>window.__transightLocalDataTest.db.activeLocalWorkspace());
 await manager(page);await choose(page,file);await page.locator('.library-restore-preview').waitFor();
 await page.getByRole('button',{name:'恢复到浏览器',exact:true}).click();
 await page.waitForFunction(previous=>window.__transightLocalDataTest.db.activeLocalWorkspace()!==previous,previous);
 return page.evaluate(()=>window.__transightLocalDataTest.db.activeLocalWorkspace());
}
async function importOriginals(runtime) {
 const {page}=runtime;
 const sample=name=>fs.readFileSync(path.join(root,'../public/samples',name));
 const pdf=sample('the-letter.pdf');
 const bookFiles=[
  {name:'illustrated.epub',mimeType:'application/epub+zip',buffer:sample('the-letter.epub')},
  {name:'original.pdf',mimeType:'application/pdf',buffer:pdf},
  ...['mobi','azw3'].map(extension=>{
   const pathToBook=path.join(root,'../.sites-runtime/kindle-import-fixtures','alice-gutenberg-11.'+extension);
   const buffer=fs.existsSync(pathToBook)?fs.readFileSync(pathToBook):makeMobi('<html><body><h1>Chapter One</h1><p>A coastal passage for '+extension+'. 读者沿着山路前行。</p></body></html>',{title:'Transfer '+extension});
   return {name:'test.'+extension,mimeType:'application/octet-stream',buffer};
  }),
 ];
 const preview={name:'需要核对.txt',mimeType:'text/plain',buffer:Buffer.from('第一章\n\n这段文字�可能不完整。')};
 const skipped={...preview,name:'取消预览.txt',buffer:Buffer.from('另一段文字�只在本次预览中显示。')};
 const broken={name:'损坏.epub',mimeType:'application/epub+zip',buffer:Buffer.from('invalid ebook')};
 for(const [mode,route,files] of [
  ['english','/',[{name:'Transfer EN.txt',mimeType:'text/plain',buffer:Buffer.from('Chapter One\n\nThe coast was quiet. The traveler opened the book.\n\nA second paragraph retained the text.')}]],
  ['chinese','/chinese',[{name:'夏日互导.txt',mimeType:'text/plain',buffer:Buffer.from('第一章 晴天\n\n海风吹拂着树梢。旅人沿着小路走向海岸，停下来读完手中的书。')}]],
  ['research','/research',[{name:'transfer paper.pdf',mimeType:'application/pdf',buffer:pdf}]],
  ...['csv','json','mdx'].map(extension=>['dictionary','/',[{name:'夏日词典.'+extension,mimeType:'application/octet-stream',buffer:sample('sample-dictionary.'+extension)}]]),
 ]){
  await page.goto(origin+route,{waitUntil:'domcontentloaded'});
  await attachLocalDataFixture(page,fixture);
  if(mode==='english'||mode==='chinese')files.push(...bookFiles);
  if(mode==='chinese')files.unshift(broken,preview,skipped);
  const digest=file=>createHash('sha256').update(file.buffer).digest('hex');
  const expected=files.filter(file=>file!==broken&&file!==skipped).map(digest);
  const excluded=mode==='chinese'?[broken,skipped].map(digest):[];
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:mode==='dictionary'?'导入词典':'导入',exact:true}).click();
  if(mode==='english'||mode==='chinese')await page.getByRole('button',{name:/导入书籍.*直接开始阅读/}).click();
  await (await chooser).setFiles(files);
  if(mode==='chinese'){
   await page.getByRole('dialog').filter({hasText:preview.name}).getByRole('button',{name:'确认导入'}).click();
   await page.getByRole('dialog').filter({hasText:skipped.name}).getByRole('button',{name:'取消'}).click();
  }
  await page.waitForFunction(async({mode,expected,excluded})=>{
   const a=window.__transightLocalDataTest,owner=a.db.activeLocalWorkspace();
   const files=mode==='dictionary'?[(await a.db.localGet(owner,'dictionary:selection'))?.blob] :
    await Promise.all((await a.db.localList(owner,mode+':file:')).map(row=>a.files.readLocalFile(owner,row.key)));
   const digests=await Promise.all(files.filter(Boolean).map(async file=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('')));
   return expected.every(digest=>digests.includes(digest))&&excluded.every(digest=>!digests.includes(digest));
  },{mode,expected,excluded});
 }
}
async function verify(page,owner,ids,note){return page.evaluate(async({owner,ids,note})=>{
 const a=window.__transightLocalDataTest,expect=(v,m)=>{if(!v)throw Error(m);},digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
 const book=await a.english.getLocalBook(owner,ids.english),original=await a.files.readLocalFile(owner,'english:file:'+ids.english),pdf=await a.files.readLocalFile(owner,'research:file:'+ids.pdf),state=await a.chinese.getLocalChineseState(owner,ids.chinese),entry=await a.db.localGet(owner,'english:entry:'+ids.english),saved=await a.db.localGet(owner,'notes:portability');
 expect(book?.title==='Source portability synthetic book','Book missing');expect(await digest(original)===ids.originalSha,'Original bytes changed');expect(await digest(pdf)===ids.pdf.slice(4),'PDF bytes changed');expect(saved?.text===note&&await saved.attachment.text()==='Synthetic note attachment','Note or nested attachment missing');expect(state.annotations[0]?.note==='Synthetic retained annotation','Annotation missing');expect(entry.page===1,'Position missing');expect((await a.preprocessing.lookupPreprocessedScenes(owner,book,'memory')).length>0,'Reusable preprocess cache missing');
 const pointer=await a.db.localGet(owner,'english:file:'+ids.english);expect(pointer?.kind==='transight-opfs-v1','Actual OPFS required');
 return {originalSha:ids.originalSha,pdfSha:ids.pdf.slice(4),note,annotationCount:state.annotations.length,page:entry.page,realOpfs:true,preprocessingReusable:true};
},{owner,ids,note});}

try{
 if(!origin){server=await createServer({configFile:path.join(root,'vite.config.ts'),root,server:{host:'127.0.0.1',port:0,strictPort:false,hmr:false,watch:null}});await server.listen();origin='http://127.0.0.1:'+server.httpServer.address().port;}
 fixture=await buildLocalDataFixture();({chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href));
 const profileA=fs.mkdtempSync(path.join(out,'profile-a-')),profileB=fs.mkdtempSync(path.join(out,'profile-b-'));
 let a=await launch(profileA);
 const ids=await a.page.evaluate(async()=>{
  const a=window.__transightLocalDataTest,owner=a.db.activeLocalWorkspace(),id='source-'+crypto.randomUUID(),zh=id+'-zh',book={id,title:'Source portability synthetic book',author:'Synthetic fixture',format:'TXT',chapters:[{id:'c1',title:'Memory chapter',paragraphs:Array.from({length:12},(_,i)=>`Memory synthetic source paragraph ${i}. Preserve the original across profiles.`)}]},original=new Blob([book.chapters[0].paragraphs.join('\n\n')],{type:'text/plain'});
  await a.english.saveLocalBook(owner,book,original);await a.english.saveLocalPosition(owner,book,{chapter:0,page:1});
  const chinese=await a.chinese.saveLocalChineseBook(owner,{...book,id:zh,title:'Synthetic Chinese annotations'},new Blob(['Synthetic Chinese original']));
  await a.db.localMutate(owner,'chinese:state:'+zh,state=>({...state,annotations:[{id:'note',kind:'bookmark',contentRevision:state.contentRevision,position:{chapter:0,paragraph:0,offset:0},color:'yellow',note:'Synthetic retained annotation',createdAt:1,updatedAt:1}]}));
  await a.db.localSet(owner,'notes:portability',{text:'Synthetic original note',attachment:new Blob(['Synthetic note attachment'])});
  const canonical=await a.english.getLocalBook(owner,id),revision=await a.hashContent(canonical.chapters),batch=a.preprocessCore.preprocessingBatches(canonical)[0],source=batch.sources[0],scene={id:'scene',batchId:batch.id,revision,summary:'memory retained scene',entities:[],locations:[],events:[],keywords:['memory'],sourceIds:[source.id],quotes:[{sourceId:source.id,quote:source.text}],provenanceMaxAnchor:batch.maxAnchor,status:'explicit',sources:[source]};
  await a.db.localSet(owner,'preprocess:task:'+id,{bookId:id,title:book.title,revision,spec:a.preprocessCore.PREPROCESS_VERSION,status:'completed',completed:1,total:1,input:10,output:5,budget:1000,reserved:0,connection:'synthetic',updatedAt:Date.now()});
  await a.db.localSet(owner,'preprocess:batch:'+revision+':'+a.preprocessCore.PREPROCESS_VERSION+':'+batch.id,{revision,scenes:[scene],input:10,output:5,completedAt:1,status:'complete'});
  await a.db.localSet(owner,'preprocess:task:pending',{status:'running',connection:'synthetic',inFlight:'synthetic',runId:'synthetic',reserved:123});await a.db.localSet(owner,'ai:profile:private',{apiKey:'SYNTHETIC-NEVER-EXPORT'});
  const pdf=await (await fetch('/samples/the-letter.pdf')).blob(),digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join(''),pdfId='pdf-'+await digest(pdf);await a.files.writeLocalFile(owner,'research:file:'+pdfId,pdf);
  await a.db.localSet(owner,'research:paper:'+pdfId,{id:pdfId,name:'the-letter.pdf',title:'Test PDF',page:1,pageCount:3,size:pdf.size,createdAt:1,updatedAt:1,revision:1,notes:[],highlights:[],noteVersions:{},highlightVersions:{}});
  return {owner,english:id,chinese:chinese.book.id,pdf:pdfId,originalSha:await digest(original)};
 });
 await enter(a.page);await a.page.reload();await attachLocalDataFixture(a.page,fixture);await verify(a.page,ids.owner,ids,'Synthetic original note');checked('source UI shows a genuinely persisted synthetic library after reload');
 const fromA=await exportUI(a.page,'profile-a.zip');checked('original More menu exports complete ZIP through browser download UI',fromA);
 await close(a);a=await launch(profileA);await enter(a.page);await a.page.getByRole('button',{name:/阅读 Source portability synthetic book/}).first().waitFor();checked('profile A restart retains visible book, notes, original bytes, progress and preprocessing',await verify(a.page,ids.owner,ids,'Synthetic original note'));await close(a);
 let b=await launch(profileB,true);await b.page.evaluate(()=>window.__transightLocalDataTest.db.localSet('local-default','notes:sentinel',{text:'Keep profile B current library'}));
 const target=await restoreUI(b.page,fromA.file);assert.notEqual(target,ids.owner);checked('original ZIP import UI creates and switches to a new workspace',await verify(b.page,target,ids,'Synthetic original note'));
 const protection=await b.page.evaluate(async target=>{const a=window.__transightLocalDataTest,pending=await a.db.localGet(target,'preprocess:task:pending');return {sentinel:(await a.db.localGet('local-default','notes:sentinel')).text,privateAbsent:await a.db.localGet(target,'ai:profile:private')===undefined,pending};},target);
 assert.equal(protection.sentinel,'Keep profile B current library');assert.equal(protection.privateAbsent,true);assert.equal(protection.pending.status,'uncertain');assert.equal(protection.pending.unconfirmed,123);assert.equal(protection.pending.needsAcknowledgement,true);assert.equal(protection.pending.connection,'');assert.equal(protection.pending.reserved,0);assert.equal(Object.hasOwn(protection.pending,'inFlight'),false);checked('restoration preserves current library, excludes credentials and pauses paid work',protection);
 const corrupt=path.join(out,'corrupt.zip');fs.writeFileSync(corrupt,Buffer.from('Synthetic invalid ZIP'));
 await manager(b.page);await choose(b.page,corrupt);await b.page.locator('.library-restore [role=alert]').waitFor();assert.equal(await b.page.evaluate(()=>window.__transightLocalDataTest.db.activeLocalWorkspace()),target);await verify(b.page,target,ids,'Synthetic original note');assert.equal(await b.page.locator('.library-restore-preview').count(),0);checked('malformed ZIP is rejected visibly without switching or changing active library');
 await b.page.evaluate(async target=>window.__transightLocalDataTest.db.localMutate(target,'notes:portability',value=>({...value,text:'Synthetic changed in B'})),target);
 const fromB=await exportUI(b.page,'profile-b.zip');await b.page.screenshot({path:path.join(out,'source-ui-exported.png'),fullPage:true});await close(b);
 b=await launch(profileB,true);await enter(b.page);await b.page.getByRole('button',{name:/阅读 Source portability synthetic book/}).first().waitFor();assert.equal(await b.page.evaluate(()=>window.__transightLocalDataTest.db.activeLocalWorkspace()),target);checked('profile B process restart preserves selected restored library and changed note',await verify(b.page,target,ids,'Synthetic changed in B'));await close(b);
 a=await launch(profileA);const returned=await restoreUI(a.page,fromB.file);assert.notEqual(returned,ids.owner);await verify(a.page,returned,ids,'Synthetic changed in B');await verify(a.page,ids.owner,ids,'Synthetic original note');checked('return ZIP through original UI retains A original while importing B changes');await close(a);
 if(process.argv.includes('--shelves')){
  for(const mobile of [false,true]){
   const runtime=await launch(fs.mkdtempSync(path.join(out,'raw-import-')),mobile);
   await importOriginals(runtime);checked((mobile?'phone':'desktop')+' file picker imports five book formats, research PDF and CSV/JSON/MDX dictionaries with original SHA-256; Chinese batches survive damaged and previewed files');
   await close(runtime);
  }
 }
 // Optional archives produced by the isolated native Windows and Android test apps.
 for(const [variable,mobile,label] of [['TRANSIGHT_ANDROID_FIXTURE_ZIP',false,'android-to-desktop'],['TRANSIGHT_WINDOWS_FIXTURE_ZIP',true,'windows-to-phone']]){
  const file=process.env[variable];
  if(!file)continue;
  const profile=fs.mkdtempSync(path.join(out,label+'-')),runtime=await launch(profile,mobile);
  await restoreUI(runtime.page,file);
  const archived=await exportUI(runtime.page,label+'.zip');
  checked('historical native fixture restored and re-exported via '+label,archived);
  await close(runtime);
 }
 assert.deepEqual(errors,[]);report({status:'PASS',archives:[fromA,fromB],browserDownloadFallbackForced:true,windowsNativeDialogsVerified:false,realUserDataTouched:false});
}catch(error){for(const context of contexts)await context.pages()[0]?.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});report({status:'FAIL',error:error instanceof Error?error.stack:String(error)});console.error(error);process.exitCode=1;}
finally{for(const context of contexts)await context.close().catch(()=>{});await server?.close();}
