
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import {pathToFileURL} from 'node:url';import {build,mergeConfig} from 'vite';
const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..'),out=path.join(app,'test-results/english-notes-ui');fs.mkdirSync(out,{recursive:true});
const source=name=>JSON.stringify(path.join(reader,name).replaceAll('\\','/'));
const fixtureId='virtual:english-notes-ui.tsx';
const fixture="\nimport React from 'react';import {createRoot} from 'react-dom/client';\nimport Reader from SOURCE('components/reader.tsx');import Preferences from SOURCE('components/reading-preferences-provider.tsx');\nimport * as db from SOURCE('lib/local-data/database.ts');import * as disk from SOURCE('lib/local-data/disk-library.ts');import * as english from SOURCE('lib/local-data/library.ts');import * as archive from SOURCE('lib/local-data/backup.ts');import {readLocalFile} from SOURCE('lib/local-data/file-store.ts');import {planArchiveMerge} from SOURCE('lib/local-data/archive-merge.ts');import {flushReaderSaveBarriers} from SOURCE('lib/reader-save-lifecycle.ts');\nimport SOURCE('app/globals.css');import SOURCE('native-app/src/native.css');import SOURCE('native-app/src/reader-skin.css');\nconst owner='english-notes-ui';const book={id:'english-paged',title:'English paged notes',author:'Synthetic QA',format:'TXT',chapters:[{id:'chapter-one',title:'Chapter One',paragraphs:['This is a long paragraph with stable original character positions. A reader can select across printed pages and retain the full sentence. '.repeat(70),'A short paragraph follows.','A final paragraph supports a second ordinary page. '.repeat(30)]},{id:'chapter-two',title:'Chapter Two',paragraphs:['A second chapter keeps navigation usable. '.repeat(30)]}]};\nwindow.__ui={owner,book,db,english,archive,readLocalFile,planArchiveMerge,flushReaderSaveBarriers};\nconst root=createRoot(document.getElementById('root'));\n(async()=>{if(!await db.localGet(owner,'english:book:'+book.id))await english.saveLocalBook(owner,book,new Blob(['synthetic original']));disk.useBrowserLibrary(owner);root.render(<div className='native-shell'><div className='native-reader-host'><Preferences><Reader/></Preferences></div></div>);})();\n".replace(/SOURCE\('([^']+)'\)/g,(_,name)=>source(name));
const transport="export async function assistFetch(){throw Error('Real AI forbidden in this synthetic test');}export async function localAssistSettingsRequest(){return {settings:{},connection:{configured:false,model:'deepseek-flash'}};}";
const config=(await import(pathToFileURL(path.join(app,'vite.config.ts')))).default;
await build(mergeConfig(config,{configFile:false,root:app,publicDir:false,logLevel:'error',plugins:[{name:'english-notes-test',enforce:'pre',resolveId(id,importer){if(id===fixtureId)return'\\0'+fixtureId;if(importer&&id.includes('local-assist/transport'))return'\\0mock-english-transport';if(importer&&/local-assist\//.test(importer.replaceAll('\\','/'))&&id==='./transport')return'\\0mock-english-transport';},load(id){if(id==='\\0'+fixtureId)return fixture;if(id==='\\0mock-english-transport')return transport;},transform(code,id){if(id.replaceAll('\\','/').endsWith('/lib/local-data/english-annotations.ts'))return code.replace('  let saved:EnglishAnnotations|undefined;',"  if((window as any).__failEnglishNoteSave){(window as any).__failEnglishNoteSave=false;throw new Error('Synthetic storage failure');}\n  let saved:EnglishAnnotations|undefined;");}}],build:{outDir:out,emptyOutDir:false,minify:false,sourcemap:false,rollupOptions:{input:fixtureId,output:{format:'iife',inlineDynamicImports:true,entryFileNames:'fixture.js'}}}}));
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/+/,''),file=path.resolve(out,name);if(name&&file.startsWith(out+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){res.setHeader('content-type',name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'application/octet-stream');res.end(fs.readFileSync(file));}else{res.setHeader('content-type','text/html; charset=utf-8');res.end('<!doctype html><meta charset="utf-8"><html class="transight-native"><body><div id="root"></div><script src="/fixture.js"></script></body></html>');}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
let browser,page;const checks=[],errors=[],external=[],layouts=[];function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,errors,external,layouts,error},null,2));}async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);report('RUNNING');}

async function pageInfo(){return page.locator('.paged-reader-counter').evaluate(el=>{const m=el.textContent.match(/本章\s+(\d+)\s*\/\s*(\d+)/);if(!m)throw Error(el.textContent);return {page:Number(m[1]),count:Number(m[2])};});}
async function firstPage(){for(let i=0;i<100&&(await pageInfo()).page>1;i++)await page.getByRole('button',{name:'上一页',exact:true}).click();assert.equal((await pageInfo()).page,1);}
async function sourceCaret(x,y){return page.evaluate(({x,y})=>{const r=document.caretRangeFromPoint(x,y);if(!r)throw Error('No caret at pointer');const p=(r.startContainer.nodeType===1?r.startContainer:r.startContainer.parentElement).closest('p[data-paged-paragraph]');if(!p)throw Error('No source paragraph at pointer');const prefix=document.createRange();prefix.selectNodeContents(p);prefix.setEnd(r.startContainer,r.startOffset);return {chapter:Number(p.dataset.chapter),paragraph:Number(p.dataset.paragraph),offset:Number(p.dataset.start)+prefix.toString().length};},{x,y});}
async function selectOnCurrentPage(){
 await firstPage();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const points=await page.evaluate(()=>{const p=[...document.querySelectorAll('.paged-reader-stack p[data-paged-paragraph]')].filter(p=>p.textContent.length>90).at(-1);if(!p)throw Error('No long source paragraph');const at=offset=>{const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);let node,remaining=offset;while(node=walker.nextNode()){if(remaining<node.textContent.length){const r=document.createRange();r.setStart(node,remaining);r.setEnd(node,remaining+1);const rect=[...r.getClientRects()].find(x=>x.width>0);return {x:rect.left+Math.min(2,rect.width/3),y:rect.top+rect.height/2};}remaining-=node.textContent.length;}throw Error('Missing source glyph');};return {a:at(p.textContent.length-60),b:at(p.textContent.length-20)};});
 await page.mouse.move(points.a.x,points.a.y);await page.mouse.down();await page.mouse.move(points.b.x,points.b.y,{steps:12});
 const start=await page.evaluate(()=>{const sel=getSelection();if(!sel?.rangeCount||sel.isCollapsed)throw Error('Real mouse drag selected no text');const r=sel.getRangeAt(0),p=r.startContainer.parentElement.closest('p[data-paged-paragraph]'),prefix=document.createRange();prefix.selectNodeContents(p);prefix.setEnd(r.startContainer,r.startOffset);return {chapter:Number(p.dataset.chapter),paragraph:Number(p.dataset.paragraph),offset:Number(p.dataset.start)+prefix.toString().length};});
 await page.mouse.up();await page.getByRole('toolbar',{name:'英文选文操作'}).waitFor();
 return start;
}
async function selectAcross(){
 const start=await selectOnCurrentPage();
 await page.getByRole('button',{name:'跨页选择',exact:true}).click();
 await page.getByRole('toolbar',{name:'英文选文操作'}).waitFor({state:'hidden'});
 await page.getByRole('button',{name:'下一页',exact:true}).click();assert.equal((await pageInfo()).page,2);
 const endBox=await page.locator('.paged-reader-stack .word').nth(5).boundingBox();assert.ok(endBox);
 const x=endBox.x+endBox.width*.75,y=endBox.y+endBox.height/2,end=await sourceCaret(x,y);
 await page.mouse.click(x,y);await page.getByRole('toolbar',{name:'英文选文操作'}).waitFor();
 assert.ok(end.chapter===start.chapter&&end.paragraph===start.paragraph&&end.offset>start.offset);
 const text=await page.evaluate(({start,end})=>__ui.book.chapters[start.chapter].paragraphs[start.paragraph].slice(start.offset,end.offset),{start,end});
 return {start,end,text};
}
async function records(){return page.evaluate(()=>__ui.db.localGet(__ui.owner,'english:annotations:'+__ui.book.id));}
async function geometry(){return page.evaluate(()=>{const rect=s=>{const el=document.querySelector(s),r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,position:getComputedStyle(el).position,zIndex:getComputedStyle(el).zIndex};};return {notes:rect('.en-notes-panel'),reading:rect('.reading-area'),footer:rect('.paged-reader-footer'),workspace:rect('.book-workspace'),paper:rect('.paged-reader-paper'),windowHeight:innerHeight,scrollHeight:document.documentElement.scrollHeight,display:getComputedStyle(document.querySelector('.book-workspace')).display,close:rect('[aria-label="收起阅读记录"]'),hit:(()=>{const r=document.querySelector('[aria-label="收起阅读记录"]').getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.outerHTML.slice(0,300);})()};});}

try{browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1366,height:900},reducedMotion:'reduce'});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));const origin='http://127.0.0.1:'+server.address().port;await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});await page.goto(origin);
await check('English bookshelf reads only the selected book, reuses it on return, and refreshes after ZIP merge',async()=>{
  const open=page.getByRole('button',{name:/^(阅读|继续阅读) English paged notes$/}).first();
  const back=page.getByRole('button',{name:'返回书架',exact:true});
  const sourceKey='english:book:english-paged',entryKey='english:entry:english-paged';
  await open.waitFor();
  await page.evaluate(async()=>{
    const {owner,english,book}=__ui;
    const makeBook=(id,title)=>({...book,id,title,chapters:[{id:'one',title:'One',paragraphs:[title+' only.']}]});
    await english.saveLocalBook(owner,makeBook('unopened','Unopened shelf title'),new Blob(['Unopened shelf title only.']));
    const donor=owner+'-incoming';
    await english.saveLocalBook(donor,makeBook('archived','Imported shelf title'),new Blob(['Imported shelf title only.']));
    const chunks=[];
    await __ui.archive.writeLocalArchive(donor,new WritableStream({write:chunk=>chunks.push(chunk)}));
    window.__incomingShelfZip=new File(chunks,'incoming.zip');
  });
  await page.getByRole('button',{name:'阅读 Unopened shelf title',exact:true}).waitFor();
  await page.evaluate(()=>{
    window.__shelfOps=[];
    const prefix=__ui.owner+'\0';
    for(const method of ['get','getAll','openCursor','openKeyCursor','put']){
      const original=IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method]=function(...args){
        const value=args[0];
        const key=typeof value==='string'?value:value?.id??value?.lower;
        if(typeof key==='string'&&key.startsWith(prefix))__shelfOps.push({method,key:key.slice(prefix.length)});
        return original.apply(this,args);
      };
    }
    __ui.db.subscribeLocalData(({workspace,key})=>{
      if(workspace===__ui.owner&&key===__ui.db.archiveMergeKey)__shelfOps.push({method:'merge',key});
    });
  });
  async function takeOps(){return page.evaluate(()=>__shelfOps.splice(0));}
  async function openReader(){await open.click();await page.locator('.paged-reader-stack [data-reader-page]').waitFor();await page.getByRole('button',{name:'添加书签',exact:true}).waitFor();}
  const reads=ops=>ops.filter(op=>op.method==='get'&&op.key.startsWith('english:book:')).map(op=>op.key);
  const scans=ops=>ops.filter(op=>['getAll','openCursor'].includes(op.method)&&['','english:entry:','english:book:'].includes(op.key));
  const reported={};
  await openReader();
  const cold=await takeOps();assert.deepEqual(reads(cold),[sourceKey]);assert.deepEqual(scans(cold),[]);reported.cold=cold;
  await page.getByRole('button',{name:'下一页',exact:true}).click();assert.equal((await pageInfo()).page,2);
  await page.waitForFunction(key=>{const i=__shelfOps.findIndex(op=>op.method==='put'&&op.key===key);return i>=0&&__shelfOps.slice(i+1).some(op=>op.method==='get'&&op.key===key);},entryKey);
  await back.click();await open.waitFor();
  const progress=await takeOps();assert.deepEqual(scans(progress),[]);assert.deepEqual(reads(progress),[]);
  assert.deepEqual([...new Set(progress.filter(op=>op.key.startsWith('english:entry:')).map(op=>op.key))],[entryKey]);reported.progressAndReturn=progress;
  await openReader();assert.equal((await pageInfo()).page,2);
  const warm=await takeOps();assert.deepEqual(reads(warm),[]);assert.deepEqual(scans(warm),[]);reported.warm=warm;
  await back.click();await open.waitFor();await takeOps();
  await page.evaluate(async()=>{
    const {owner,archive,db,planArchiveMerge}=__ui,restored=owner+'-staged';
    await archive.restoreLocalArchive(restored,[__incomingShelfZip]);
    const incoming=new Map((await db.localList(restored,'')).map(row=>[row.key,row.value]));
    incoming.set('english:file:archived',await __ui.readLocalFile(restored,'english:file:archived'));
    // Native folder merges announce only after commit. Exercise that same notification
    // boundary on the IndexedDB preview, whose restore API requires a fresh workspace.
    const {changes}=await planArchiveMerge({
      get:key=>db.localGet(owner,key),
      keys:async prefix=>(await db.localList(owner,prefix)).map(row=>row.key),
    },incoming);
    await db.localRecordsTransaction(owner,[...changes.keys()],()=>({changes,result:true}));
    db.announceLocalArchiveMerge(owner);
  });
  await page.getByRole('button',{name:'阅读 Imported shelf title',exact:true}).waitFor();
  const merged=await takeOps(),event=merged.findIndex(op=>op.method==='merge');
  assert.ok(event>=0);reported.refresh=scans(merged.slice(event+1));assert.ok(reported.refresh.some(op=>op.key==='english:entry:'));
  await openReader();
  const afterRestore=await takeOps();assert.deepEqual(reads(afterRestore),[sourceKey]);assert.deepEqual(scans(afterRestore),[]);reported.afterRestore=afterRestore;
  fs.writeFileSync(path.join(out,'english-shelf-operations.json'),JSON.stringify(reported,null,2));
  await firstPage();
});
await check('Fixed single-page English pagination keeps long paragraphs continuous with a stable footer',async()=>{const count=(await pageInfo()).count;assert.ok(count>3);const pieces=[],heights=[],footerTops=[];for(let i=0;i<count;i++){assert.equal(await page.locator('.paged-reader-stack [data-reader-page]').count(),1);const current=await page.evaluate(()=>({parts:[...document.querySelectorAll('.paged-reader-stack p[data-paged-paragraph]')].map(p=>({paragraph:Number(p.dataset.paragraph),start:Number(p.dataset.start),end:Number(p.dataset.end),text:p.textContent})),height:document.querySelector('.paged-reader-paper').getBoundingClientRect().height,footerTop:document.querySelector('.paged-reader-footer').getBoundingClientRect().top,scrollHeight:document.documentElement.scrollHeight,windowHeight:innerHeight}));pieces.push(...current.parts);heights.push(current.height);footerTops.push(current.footerTop);assert.ok(current.scrollHeight<=current.windowHeight+1);if(i<count-1)await page.getByRole('button',{name:'下一页',exact:true}).click();}assert.ok(Math.max(...heights)-Math.min(...heights)<1);assert.ok(Math.max(...footerTops)-Math.min(...footerTops)<1);const paragraphs=await page.evaluate(()=>__ui.book.chapters[0].paragraphs);for(let p=0;p<paragraphs.length;p++){const parts=pieces.filter(x=>x.paragraph===p);assert.equal(parts.map(x=>x.text).join(''),paragraphs[p]);let end=0;for(const part of parts){assert.equal(part.start,end);end=part.end;}assert.equal(end,paragraphs[p].length);}await firstPage();});
await check('Notes remain a right sidebar or right overlay at 1366, 1200, and 1000 pixels without covering page controls',async()=>{for(const viewport of [{width:1366,height:900},{width:1200,height:820},{width:1000,height:700}]){await page.setViewportSize(viewport);await page.getByRole('button',{name:'打开阅读记录',exact:true}).click();await page.getByLabel('英文笔记与书签',{exact:true}).waitFor();const g=await geometry();layouts.push({viewport,...g});assert.equal(g.display,'grid');assert.ok(Math.abs(g.notes.top-g.reading.top)<=2,JSON.stringify(g));assert.ok(Math.abs(g.notes.right-g.workspace.right)<=2,JSON.stringify(g));assert.ok(g.notes.height>300);assert.ok(g.notes.width>=260,JSON.stringify(g));const overlap=Math.min(g.notes.right,g.footer.right)-Math.max(g.notes.left,g.footer.left)>1&&Math.min(g.notes.bottom,g.footer.bottom)-Math.max(g.notes.top,g.footer.top)>1;assert.equal(overlap,false,JSON.stringify(g));assert.ok(g.footer.bottom<=viewport.height+1);if(viewport.width===1366)assert.ok(g.notes.left>=g.reading.right-1);else assert.equal(g.notes.position,'absolute');await page.screenshot({path:path.join(out,'notes-'+viewport.width+'.png')});await page.getByRole('button',{name:'收起阅读记录',exact:true}).click();}await page.setViewportSize({width:1366,height:900});await firstPage();});
let selected;
await check('Cross-page color selection opens the editor; retrying a failed write can save the highlight with a blank note',async()=>{selected=await selectAcross();await page.getByRole('toolbar',{name:'英文选文操作'}).getByRole('button',{name:'划线',exact:true}).click();await page.evaluate(()=>{window.__failEnglishNoteSave=true;});
await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'黄色',exact:true}).click();
const editor=page.locator('.en-note-dialog');
await editor.getByRole('alert').filter({hasText:'Synthetic storage failure'}).waitFor();
assert.ok(await editor.getByRole('textbox').evaluate(el=>el===document.activeElement));
assert.equal(await editor.locator('blockquote').innerText(),selected.text);
assert.equal(await editor.getByRole('textbox').inputValue(),'');
await editor.getByRole('button',{name:'保存笔记',exact:true}).click();
await editor.waitFor({state:'hidden'});
await page.waitForFunction(async()=>((await __ui.db.localGet(__ui.owner,'english:annotations:'+__ui.book.id))?.annotations||[]).length===1);const state=await records();assert.equal(state.annotations[0].range.text,selected.text);assert.deepEqual(state.annotations[0].range.start,selected.start);assert.deepEqual(state.annotations[0].range.end,selected.end);assert.ok(await page.locator('.paged-reader-stack mark[data-annotation-id]').count()>0);await page.getByRole('button',{name:'上一页',exact:true}).click();assert.ok(await page.locator('.paged-reader-stack mark[data-annotation-id]').count()>0);});
await check('A real cross-page selection can become a note and remain editable in the right sidebar',async()=>{const next=await selectAcross();assert.deepEqual(next,selected);const original=(await records()).annotations[0];await page.getByRole('toolbar',{name:'英文选文操作'}).getByRole('button',{name:'批注',exact:true}).click();
await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').waitFor({state:'hidden'});
const [blank]=(await records()).annotations;assert.equal(blank.id,original.id);assert.equal(blank.kind,'highlight');assert.equal(blank.color,original.color);assert.deepEqual(blank.range,original.range);assert.equal(blank.note,'');
const annotationInput=page.getByLabel('英文阅读笔记');
await selectAcross();await page.getByRole('toolbar',{name:'英文选文操作'}).getByRole('button',{name:'划线',exact:true}).click();
await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'黄色',exact:true}).click();
await annotationInput.waitFor();await page.keyboard.type('Discard this comment');await page.keyboard.press('Escape');
await annotationInput.waitFor({state:'hidden'});assert.deepEqual((await records()).annotations,[blank]);
await selectAcross();await page.getByRole('toolbar',{name:'英文选文操作'}).getByRole('button',{name:'划线',exact:true}).click();
await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'黄色',exact:true}).click();await annotationInput.waitFor();
await page.keyboard.type('A saved cross-page interpretation.');
assert.equal(await page.getByLabel('英文阅读笔记').inputValue(),'A saved cross-page interpretation.');await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').waitFor({state:'hidden'});assert.equal((await records()).annotations[0].kind,'highlight');await page.getByRole('button',{name:'打开阅读记录',exact:true}).click();await page.locator('.panel-record-row').first().click();await page.getByRole('button',{name:'编辑笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').fill('Edited interpretation remains attached.');await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').waitFor({state:'hidden'});assert.equal((await records()).annotations[0].note,'Edited interpretation remains attached.');await page.locator('[data-slot="dialog-overlay"]').waitFor({state:'hidden'});for(const viewport of [{width:1366,height:900},{width:1200,height:820},{width:1000,height:700}]){await page.setViewportSize(viewport);await page.screenshot({path:path.join(out,'notes-saved-'+viewport.width+'.png')});}await page.setViewportSize({width:1366,height:900});await page.getByRole('button',{name:'收起阅读记录',exact:true}).click();});
await check('Bookmarks on two pages of one paragraph remain distinct and navigate back to their source offsets',async()=>{await firstPage();await page.getByRole('button',{name:'添加书签',exact:true}).click();await page.waitForFunction(async()=>((await __ui.db.localGet(__ui.owner,'english:annotations:'+__ui.book.id))?.annotations||[]).filter(x=>x.kind==='bookmark').length===1);await page.getByRole('button',{name:'下一页',exact:true}).click();await page.getByRole('button',{name:'添加书签',exact:true}).click();await page.waitForFunction(async()=>((await __ui.db.localGet(__ui.owner,'english:annotations:'+__ui.book.id))?.annotations||[]).filter(x=>x.kind==='bookmark').length===2);const marks=(await records()).annotations.filter(x=>x.kind==='bookmark');assert.equal(marks[0].position.paragraph,marks[1].position.paragraph);assert.notEqual(marks[0].position.offset,marks[1].position.offset);await page.getByRole('button',{name:'打开阅读记录',exact:true}).click();await page.locator('.en-notes-tabs').getByRole('button',{name:'书签',exact:true}).click();const rows=page.locator('.panel-record-row');assert.deepEqual(await rows.evaluateAll(items=>items.map(el=>el.getBoundingClientRect().height)),[66,66]);await rows.first().click();assert.equal(await page.getByRole('button',{name:'确认跳转此页',exact:true}).count(),0);await page.getByRole('button',{name:'查看原文',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.paged-reader-counter')?.textContent.includes('1 /'));await page.getByRole('button',{name:'确认跳转此页',exact:true}).click();});
await check('Real cross-page translation action opens the exact complete original text without a paid request',async()=>{const next=await selectAcross();assert.deepEqual(next,selected);await page.getByRole('toolbar',{name:'英文选文操作'}).getByRole('button',{name:'翻译 / 解析',exact:true}).click();await page.getByLabel('阅读助手',{exact:true}).waitFor({state:'visible'});assert.equal(await page.locator('.analysis-section .selected-quote').first().textContent(),selected.text);await page.getByRole('button',{name:'收起阅读助手',exact:true}).first().click();});
await check('Cross-page source anchors and notes survive restart and repagination',async()=>{await firstPage();await page.getByRole('button',{name:'下一页',exact:true}).click();await page.waitForTimeout(600);const before=await page.evaluate(()=>__ui.db.localGet(__ui.owner,'english:entry:'+__ui.book.id));assert.ok(before.paragraph!==undefined&&before.offset>0);await page.reload();await page.getByRole('button',{name:'继续阅读 English paged notes',exact:true}).click({timeout:1500}).catch(()=>{});await page.locator('.paged-reader-stack [data-reader-page]').waitFor();const after=await records();assert.equal(after.annotations.length,3);assert.equal(after.annotations.find(x=>x.kind==='highlight').range.text,selected.text);await page.setViewportSize({width:1050,height:850});await page.waitForTimeout(250);assert.equal((await records()).annotations.find(x=>x.kind==='highlight').range.text,selected.text);});
await page.screenshot({path:path.join(out,'annotated.png')});
await check('One ZIP carries English annotations and duplicate-library merge keeps identical notes once',async()=>{const result=await page.evaluate(async()=>{const chunks=[],before=await __ui.db.localGet(__ui.owner,'english:annotations:'+__ui.book.id);await __ui.archive.writeLocalArchive(__ui.owner,new WritableStream({write:chunk=>chunks.push(chunk)}));const target='english-notes-restored';await __ui.archive.restoreLocalArchive(target,[new File(chunks,'notes.zip')]);const restored=await __ui.db.localGet(target,'english:annotations:'+__ui.book.id);const current=new Map((await __ui.db.localList(__ui.owner,'')).map(r=>[r.key,r.value]));const incoming=new Map([['english:book:copy-id',{...__ui.book,id:'copy-id'}],['english:entry:copy-id',{...(await __ui.db.localGet(__ui.owner,'english:entry:'+__ui.book.id)),id:'copy-id'}],['english:annotations:copy-id',{...before,bookId:'copy-id'}]]);const merged=await __ui.planArchiveMerge({get:async key=>current.get(key),keys:async prefix=>[...current.keys()].filter(k=>k.startsWith(prefix))},incoming);return {before,restored,added:merged.result.annotations,changes:[...merged.changes.keys()]};});assert.deepEqual(result.restored,result.before);assert.equal(result.added,0);assert.ok(!result.changes.includes('english:annotations:copy-id'));});
await check('Failed note save retains the draft and original record, then succeeds on retry',async()=>{await page.getByRole('button',{name:'打开阅读记录',exact:true}).click();await page.locator('.en-notes-tabs').getByRole('button',{name:'划线与笔记',exact:true}).click();await page.locator('.panel-record-row').first().click();await page.getByRole('button',{name:'编辑笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').fill('Retry keeps this unsaved note.');await page.evaluate(()=>{window.__failEnglishNoteSave=true;});await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByRole('alert').filter({hasText:'Synthetic storage failure'}).waitFor();assert.equal(await page.evaluate(()=>__ui.flushReaderSaveBarriers()),false);assert.equal(await page.getByLabel('英文阅读笔记').inputValue(),'Retry keeps this unsaved note.');assert.equal((await records()).annotations.find(x=>x.kind==='highlight').note,'Edited interpretation remains attached.');await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').waitFor({state:'hidden'});assert.equal((await records()).annotations.find(item=>item.kind==='highlight').note,'Retry keeps this unsaved note.');});
await check('Clearing the annotation text preserves the same highlight, color and source',async()=>{
  const original=(await records()).annotations.find(item=>item.kind==='highlight');
  await page.getByRole('button',{name:'编辑笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').fill('  ');
  await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').waitFor({state:'hidden'});
  const saved=(await records()).annotations.find(item=>item.id===original.id);
  assert.equal(saved.note,'');assert.equal(saved.kind,'highlight');assert.equal(saved.color,original.color);assert.deepEqual(saved.range,original.range);
  await page.getByRole('button',{name:'添加批注',exact:true}).waitFor();
});
await check('Deleting a note removes its highlight while bookmarks remain',async()=>{await page.getByRole('button',{name:'删除阅读记录',exact:true}).click();await page.waitForFunction(async()=>((await __ui.db.localGet(__ui.owner,'english:annotations:'+__ui.book.id))?.annotations||[]).length===2);assert.equal(await page.locator('.paged-reader-stack mark[data-annotation-id]').count(),0);assert.ok((await records()).annotations.every(item=>item.kind==='bookmark'));await page.getByRole('button',{name:'收起阅读记录',exact:true}).click();});
await check('Direct annotation stays colorless after saving and reloading',async()=>{
  const directRange=await selectAcross();await page.getByRole('toolbar',{name:'英文选文操作'}).getByRole('button',{name:'批注',exact:true}).click();
  await page.getByLabel('英文阅读笔记').fill('Standalone bookmark-free note');await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByLabel('英文阅读笔记').waitFor({state:'hidden'});
  const note=(await records()).annotations.find(item=>item.kind==='note');assert.equal(note.color,undefined);assert.deepEqual(note.range,directRange);
  await page.evaluate(async()=>{const key='english:annotations:'+__ui.book.id;const saved=await __ui.db.localGet(__ui.owner,key);const legacy={...saved,annotations:saved.annotations.map(a=>a.kind==='note'?{...a,color:'yellow'}:a)};await __ui.db.localSet(__ui.owner,key,legacy);
    const library=new Map((await __ui.db.localList(__ui.owner,'')).map(row=>[row.key,row.value]));const incoming=new Map([['english:book:'+__ui.book.id,__ui.book],[key,saved]]);
    const merge=await __ui.planArchiveMerge({get:async id=>library.get(id),keys:async prefix=>[...library.keys()].filter(id=>id.startsWith(prefix))},incoming);if(merge.result.annotations!==0)throw Error('Duplicate legacy note during restore');});
  await page.reload();await page.getByRole('button',{name:'继续阅读 English paged notes',exact:true}).click({timeout:1500}).catch(()=>{});
  await firstPage();const mark=page.locator('.paged-reader-stack mark[data-kind="note"]').first();await mark.waitFor();
  assert.equal(await mark.getAttribute('data-color'),null);assert.equal(await mark.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
});
await check('Selected text toolbar closes on returning to the shelf by button or browser back',async()=>{
  const toolbar=page.getByRole('toolbar',{name:'英文选文操作'});
  const reopen=page.getByRole('button',{name:/^(继续阅读|阅读) English paged notes$/}).first();
  for(const exit of ['button','history']){
    await selectOnCurrentPage();
    if(exit==='button')await page.getByRole('button',{name:'返回书架',exact:true}).click();
    else await page.goBack();
    await reopen.waitFor();
    await toolbar.waitFor({state:'hidden'});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await toolbar.count(),0);
    await reopen.click();
    await page.locator('.paged-reader-stack [data-reader-page]').waitFor();
    assert.equal(await toolbar.count(),0);
  }
});
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await page.screenshot({path:path.join(out,'verified.png')});report('PASS');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
