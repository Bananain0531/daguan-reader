import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import {createServer} from 'vite';
import {researchPreviewSample} from './preview/research-sample.mjs';
const app=path.resolve(import.meta.dirname,'..'),root=path.resolve(app,'..').replaceAll('\\','/'),out=path.join(app,'test-results/research-focus-layout');fs.mkdirSync(out,{recursive:true});
const sample=researchPreviewSample(true),checks=[],errors=[],external=[];let browser,server,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,errors,external,error},null,2));}
async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);report('RUNNING');}
const source=()=>page.locator('.rpv-continuous-viewport');
const geometry=()=>source().evaluate(el=>({top:el.scrollTop,left:el.scrollLeft,width:el.querySelector('[data-page-number="1"]').getBoundingClientRect().width}));
try{
 server=await createServer({root:app,cacheDir:path.join(out,'vite-cache'),configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1399,height:893}});page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
 await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
 await page.evaluate(async root=>{const base='/@fs/'+root,db=await import(base+'/lib/local-data/database.ts'),disk=await import(base+'/lib/local-data/disk-library.ts'),prefs=await import(base+'/lib/research-reading-preferences.ts');const owner='focus-layout-'+crypto.randomUUID();disk.useBrowserLibrary(owner);await prefs.updateResearchReadingPreferences(owner,{autoTranslate:false,paragraphFocus:true,sentenceHover:true});window.__focus={owner,db,prefs};},root);
 await page.locator('nav[aria-label="阅读模式"] a[href="/research"]').click();await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles({name:'Synthetic figure study.pdf',mimeType:'application/pdf',buffer:Buffer.from(sample.pdf,'base64')});
 await page.waitForFunction(()=>document.querySelector('.rpv-continuous-pages [data-page-number="1"] .rpv-text-layer span'));
 await page.evaluate(async({root,sample})=>{const base='/@fs/'+root,{owner,db}=window.__focus;const [paper]=await db.localList(owner,'research:paper:');window.__focus.paper=paper.value.id;const {retainResearchTextDocument}=await import(base+'/lib/research-import-recognition.ts'),{readPdfTextContent}=await import(base+'/lib/pdf-text-content.ts'),{researchTranslationPageText}=await import(base+'/lib/research-translation-layout.ts'),{buildResearchTranslationBlocks}=await import(base+'/lib/research-translation-blocks.ts'),cache=await import(base+'/lib/research-translation-cache.ts');const blob=new Blob([Uint8Array.from(atob(sample.pdf),c=>c.charCodeAt(0))]),lease=retainResearchTextDocument(blob),{pdf}=await lease.doc.ready,pages=[];for(let number=1;number<=pdf.numPages;number++){const p=await pdf.getPage(number),content=await readPdfTextContent(p);pages.push({page:number,text:researchTranslationPageText(content.items.filter(item=>'str'in item),p.view[2]-p.view[0])});}const built=await buildResearchTranslationBlocks(pages,pdf.numPages),identity=await(await(await import(base+'/lib/local-assist/research-client.ts')).assistResearchFetch('/api/research/translation',{headers:{'X-Reading-Owner':owner}})).json();await cache.saveResearchTranslationIdentity(owner,paper.value.id,identity);const normalize=s=>s.replace(/\s+/g,' ').trim(),entries=Object.entries(sample.translations),blocks=built.blocks.map(block=>({...block,translation:entries.filter(([en])=>normalize(block.text).includes(normalize(en))).sort(([a],[b])=>normalize(block.text).indexOf(normalize(a))-normalize(block.text).indexOf(normalize(b))).map(([,zh])=>zh).join(''),continuityVersion:2}));for(let i=0;i<blocks.length;i+=12)await cache.saveResearchTranslationCache(owner,paper.value.id,identity.cacheKey,blocks.slice(i,i+12));lease.release();window.dispatchEvent(new Event('transight-ai-connection-changed'));},{root,sample});
 await page.getByRole('group',{name:'科研阅读显示模式'}).getByRole('button',{name:'对照',exact:true}).click();await page.locator('.research-reflow-figure').first().waitFor();await pause(500);
 await check('comparison has no page-progress or source zoom rows and exposes divider actions',async()=>{
  assert.equal(await page.locator('.research-task-strip,.rpv-original-pane>.rpv-pane-controls').count(),0);
  await page.getByRole('button',{name:'交换原文与译文位置',exact:true}).waitFor();await page.getByRole('button',{name:'上下排列',exact:true}).waitFor();
 });
 await check('repeated clicks retain paragraph focus, original zoom and scroll position',async()=>{
  const line=page.locator('[data-page-number="1"] .rpv-text-layer span').filter({hasText:'Three synthetic groups were measured.'}).first();
  await line.click();await page.locator('.rpv-paragraph-focus[data-focus-kind="paragraph"]').waitFor();await pause(900);
  const before=await geometry();await line.click();await pause(600);const after=await geometry();
  assert.ok(Math.abs(before.width-after.width)<1&&Math.abs(before.top-after.top)<2&&Math.abs(before.left-after.left)<2,JSON.stringify({before,after}));
  assert.equal(await page.locator('.rpv-paragraph-focus[data-focus-kind="paragraph"]').count(),1);
  assert.ok(await page.locator('.research-reflow-block .is-sentence-active,.research-reflow-block.is-focused:not(.has-active-sentence)').count()>0,'matching translated sentence or paragraph stays shaded');
  const second=page.locator('[data-page-number="1"] .rpv-text-layer span').filter({hasText:'Each bar shows one group score.'}).first();
  await second.click();await pause(500);const secondGeometry=await geometry();
  assert.ok(Math.abs(after.width-secondGeometry.width)<1&&Math.abs(after.top-secondGeometry.top)<2&&Math.abs(after.left-secondGeometry.left)<2,'another sentence in the same paragraph must not recenter the source');
  assert.match(await page.locator('.research-reflow-block .is-sentence-active').innerText(),/每根柱/,'corresponding translated sentence changes');
  await page.screenshot({path:path.join(out,'repeated-paragraph-focus.png')});
 });
 await check('clicking artwork focuses source and translated figure, repeated clicks do not exit',async()=>{
  await page.getByRole('button',{name:'退出段落聚焦',exact:true}).click();await pause(500);
  const point=await page.locator('[data-page-number="1"]').evaluate(el=>{const r=el.getBoundingClientRect();return {x:r.x+r.width*.43,y:r.y+r.height*.65};});
  await page.mouse.click(point.x,point.y);await page.locator('.rpv-paragraph-focus[data-focus-kind="figure"]').waitFor();await pause(800);
  const before=await geometry(),focus=await page.locator('.rpv-paragraph-focus[data-focus-kind="figure"]').boundingBox();
  await page.mouse.click(focus.x+focus.width*.5,focus.y+focus.height*.5);await pause(500);
  const after=await geometry();assert.ok(Math.abs(before.width-after.width)<1&&Math.abs(before.top-after.top)<2,JSON.stringify({before,after}));
  assert.equal(await page.locator('.rpv-paragraph-focus[data-focus-kind="figure"]').count(),1);
  assert.equal(await page.locator('.research-reflow-figure.is-focused').count(),1,'matching translated figure stays focused');
  await page.screenshot({path:path.join(out,'figure-focus.png')});
  await source().focus();await page.keyboard.press('Escape');await page.locator('.rpv-paragraph-focus').waitFor({state:'hidden'});
 });
 await check('swap and vertical layout preserve document nodes and support keyboard resizing',async()=>{
  const pane=()=>page.locator('.rpv-original-pane'),translated=()=>page.locator('.rpv-reflow-comparison');
  const before=await pane().boundingBox();await page.getByRole('button',{name:'交换原文与译文位置',exact:true}).click();await pause(300);const swapped=await pane().boundingBox();assert.ok(swapped.x>before.x+200);assert.ok((await translated().boundingBox()).x<swapped.x);
  await page.getByRole('button',{name:'上下排列',exact:true}).click();await pause(500);const original=await pane().boundingBox(),target=await translated().boundingBox();assert.ok(original.y>target.y+150);assert.ok(Math.abs(original.width-target.width)<2);
  const divider=page.getByRole('separator',{name:'调整双文档高度',exact:true});await divider.focus();const start=Number(await divider.getAttribute('aria-valuenow'));await page.keyboard.press('ArrowDown');await pause(300);assert.ok(Number(await divider.getAttribute('aria-valuenow'))>start);
  await page.screenshot({path:path.join(out,'stacked-swapped.png')});
  await page.getByRole('button',{name:'左右排列',exact:true}).click();await page.getByRole('button',{name:'交换原文与译文位置',exact:true}).click();await pause(400);
  assert.ok((await pane().boundingBox()).x<(await translated().boundingBox()).x);assert.equal(await page.locator('.rpv-continuous-pages>.page').count(),3);
 });
 await check('comparison arrangement is restored for this paper after reload',async()=>{
  await page.getByRole('button',{name:'交换原文与译文位置',exact:true}).click();await page.getByRole('button',{name:'上下排列',exact:true}).click();await pause(200);
  const saved=await page.evaluate(()=>{const {owner,paper}=window.__focus;return {key:'research-comparison-layout:'+owner+':'+paper,value:localStorage.getItem('research-comparison-layout:'+owner+':'+paper)};});
  assert.equal(JSON.parse(saved.value).stacked,true);assert.equal(JSON.parse(saved.value).swapped,true);
  await page.reload();await page.locator('.rpv-continuous-pages .rpv-text-layer span').first().waitFor();
  const modes=page.getByRole('group',{name:'科研阅读显示模式'});await modes.getByRole('button',{name:'对照',exact:true}).click();
  await page.locator('.rpv-page-spread.is-stacked.is-swapped').waitFor();assert.equal(await page.evaluate(key=>localStorage.getItem(key),saved.key),saved.value);
  await page.getByRole('button',{name:'左右排列',exact:true}).click();await page.getByRole('button',{name:'交换原文与译文位置',exact:true}).click();
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);report('PASS');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await server?.close();}
