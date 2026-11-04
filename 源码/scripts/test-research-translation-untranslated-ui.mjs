import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_RESEARCH_ORIGIN||'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const output=path.resolve('tmp/research-translation-sidebar-repro');
fs.mkdirSync(output,{recursive:true});
// Default invocation covers stale-cache rejection and an explicit two-title retry.
const variant=process.env.TRANSIGHT_FIGURE_VARIANT||'legacy';
assert.ok(['fresh','legacy'].includes(variant));
const overlap=process.env.TRANSIGHT_FIGURE_SOURCE_GEOMETRY==='legacy-overlap';
const overlapFull=overlap&&process.env.TRANSIGHT_FIGURE_OVERLAP_FULL==='1';
const offBaseline=overlap||process.env.TRANSIGHT_FIGURE_SOURCE_GEOMETRY==='off-baseline';
const viewportHeight=Number(process.env.TRANSIGHT_FIGURE_HEIGHT||912);
const label=process.env.TRANSIGHT_FIGURE_LABEL||variant+(overlap?(overlapFull?'-legacy-overlap-full':'-legacy-overlap'):offBaseline?'-off-baseline':'')+'-'+(process.env.TRANSIGHT_FIGURE_WIDTH||1280)+'x'+viewportHeight;
const viewportWidth=Number(process.env.TRANSIGHT_FIGURE_WIDTH||1280);
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:viewportWidth,height:viewportHeight},storageState:'tmp/unified-ui-auth.json'});
const page=await context.newPage();
const calls=[],errors=[],forbidden=[],remote=[];
const identity={model:'mock-page-seven-figures',providerRevision:'figure-ui-r1',cacheKey:'research-translation-v1:'+'9'.repeat(64)};
const chineseTitle='基于P300疲劳量表标签，比较逻辑回归、线性判别分析和其他机器学习分类方法在语音疲劳检测任务中的完整实验结果';
function translate(block){
 if(block.text.length<220&&/Comparison for/i.test(block.text))return (/Precision Comparison/i.test(block.text)?'精确率':/Recall Comparison/i.test(block.text)?'召回率':/F1 Comparison/i.test(block.text)?'F1得分':'准确率')+'比较：'+chineseTitle;
 if(/^(?:(?:LR|LDA|KNN|CART|NB|SVM|MLP)\s*)+$/.test(block.text.trim()))return block.text.trim();
 if(/^Gao et al\.|^FIGURE|^10\.3389|^Frontiers|^frontiersin\.org/.test(block.text.trim()))return block.text.trim();
 if(/^\s*[A-D]\s*$/.test(block.text))return block.text.trim();
 if(/^[\s\d.,()\-%+*/=]+$/.test(block.text))return block.text.trim();
 if(block.text.trim().length<8)return '图';
 return '研究比较不同方法在疲劳识别中的表现，并报告实验数据、统计结果和研究结论。';
}
await context.route('**/api/**',async route=>{
 const request=route.request(),pathname=new URL(request.url()).pathname;
 if(pathname==='/api/assist/v2'){
  const body=request.postDataJSON();
  if(body.task==='research-identity'&&body.kind==='translation')return route.fulfill({json:identity});
  if(body.task==='research-translation'){
   assert.ok(Array.isArray(body.input?.blocks));calls.push(body.input);
   return route.fulfill({json:{...identity,translations:body.input.blocks.map(block=>({id:block.id,translation:translate(block)}))}});
  }
  forbidden.push({path:pathname,task:body.task});return route.abort();
 }
 if(request.method()==='GET')return route.continue();
 forbidden.push({path:pathname,method:request.method()});return route.abort();
});
page.on('pageerror',error=>errors.push(error.message));
page.on('request',request=>{if(/^https?:/.test(request.url())&&!request.url().startsWith(origin))remote.push(request.url());});
const settled=()=>page.waitForFunction(()=>document.querySelector('.rpv-page')?.getAttribute('aria-busy')==='false'&&document.querySelector('.rpv-page canvas')?.dataset.renderedPage===document.querySelector('input[aria-label="论文页码"]')?.value&&!document.querySelector('.rpv-footer')?.textContent?.includes('正在准备全文搜索'),null,{timeout:45000});
async function go(number){await page.getByLabel('论文页码',{exact:true}).fill(String(number));await page.getByLabel('论文页码',{exact:true}).press('Enter');await settled();}
async function openTranslation(){const button=page.getByRole('button',{name:'全文翻译与双语对照',exact:true});if(await button.isVisible())await button.click();else{await page.locator('.rpv-more-tools summary').click();await page.locator('.rpv-more-tools').getByRole('button',{name:'全文翻译与双语对照',exact:true}).click();}await page.getByRole('region',{name:'全文翻译控制',exact:true}).waitFor();await settled();}
const save=(name,value)=>fs.writeFileSync(path.join(output,name),JSON.stringify(value,null,2));
try{
 await page.goto(origin+'/research',{waitUntil:'networkidle'});
 await page.locator('.research-shelf').waitFor({timeout:45000});
 await page.waitForFunction(()=>{const input=document.querySelector('input[aria-label="导入科研PDF"]');const key=input&&Object.keys(input).find(key=>key.startsWith('__reactProps'));return key&&input[key].ref?.current===input;});
 await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles(path.resolve('tmp/research-test-document.pdf'));
 await settled();await go(7);
 await page.screenshot({path:path.join(output,label+'-original.png'),animations:'disabled'});
 const fixturePath=path.resolve(overlap?'scripts/fixtures/research-translation-figure-legacy-overlap-ocr.json':'scripts/fixtures/research-translation-figure-ocr.json');
 const rawPath=fixturePath;
 const prior=fs.existsSync(rawPath)&&process.env.TRANSIGHT_FIGURE_RECOGNIZE!=='1'?JSON.parse(fs.readFileSync(rawPath,'utf8')):null;
 const extra=overlapFull?JSON.parse(fs.readFileSync('scripts/fixtures/research-translation-figure-ocr.json','utf8')).filtered:null;
 const source=await page.evaluate(async({base64,prior,offBaseline,overlap,extra})=>{
  const pdfModule=await import('/node_modules/pdfjs-dist/legacy/build/pdf.mjs');pdfModule.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs';
  const pdf=await pdfModule.getDocument({data:Uint8Array.from(atob(base64),value=>value.charCodeAt(0))}).promise;
  const {researchTranslationPageText,mergeResearchTranslationPage}=await import('/lib/research-translation-layout.ts');
  const {researchTranslationNativeRects,filterResearchTranslationOcrResult}=await import('/lib/research-translation-ocr.ts');
  const {researchOcrResultFromData,RESEARCH_FULL_PAGE_REGION,RESEARCH_OCR_MAX_PIXELS}=await import('/lib/research-ocr.ts');
  const nativePages=[];let native,raw;
  for(let number=1;number<=pdf.numPages;number++){
   const sheet=await pdf.getPage(number),content=await sheet.getTextContent(),viewport=sheet.getViewport({scale:1});
   const items=content.items.filter(item=>'str'in item);
   nativePages.push({page:number,text:researchTranslationPageText(items,viewport.width)});
   if(number!==7)continue;
   native={viewport:{width:viewport.width,height:viewport.height,transform:viewport.transform},content,rects:researchTranslationNativeRects(content,viewport)};
   if(prior){raw=prior.raw;continue;}
   const scale=Math.max(.1,Math.min(3,Math.sqrt(RESEARCH_OCR_MAX_PIXELS/(viewport.width*viewport.height)),3000/Math.max(viewport.width,viewport.height)));
   const rendered=sheet.getViewport({scale}),canvas=document.createElement('canvas');canvas.width=Math.ceil(rendered.width);canvas.height=Math.ceil(rendered.height);
   const ctx=canvas.getContext('2d',{willReadFrequently:true});await sheet.render({canvas,canvasContext:ctx,viewport:rendered,background:'#ffffff'}).promise;
   ctx.fillStyle='#fff';for(const rect of native.rects)ctx.fillRect(rect.x*canvas.width-1,rect.y*canvas.height-1,rect.width*canvas.width+2,rect.height*canvas.height+2);
   const encoded=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
   const tesseract=await import('/node_modules/.vite/deps/tesseract__js.js');
   const worker=await (tesseract.createWorker||tesseract.default.createWorker)('eng+chi_sim',1,{workerPath:'/vendor/ocr/worker.min.js',corePath:'/vendor/ocr/core',langPath:'/vendor/ocr/lang',workerBlobURL:false,gzip:true});
   try{await worker.setParameters({preserve_interword_spaces:'1',tessedit_pageseg_mode:'11'});const recognized=await worker.recognize(encoded,{}, {text:true,blocks:true});raw=researchOcrResultFromData({page:7,width:canvas.width,height:canvas.height,region:RESEARCH_FULL_PAGE_REGION},recognized.data);}finally{await worker.terminate();}
  }
  // These two leading OCR tokens match the public-title examples in the actual
  // old cache: a spurious Han plot stroke and the numeric prefix of F1.
  // Keep them on their title's line, where current layout correctly preserves
  // the complete source rather than treating them as isolated graphic noise.
  if(!overlap)raw.words=raw.words.flatMap(word=>{
   if(word.text!=='Recall'&&word.text!=='F1')return [word];
   const title=offBaseline?{...word,x:word.text==='F1'?.548831:.204952,y:.296613,height:.006334}:word;
   return [{...title,text:word.text==='Recall'?'本':'10',confidence:offBaseline?(word.text==='Recall'?23:93):95,x:offBaseline?(word.text==='Recall'?.187758:.522008):word.x-(word.text==='Recall'?.009:.018),y:offBaseline?.303907:word.y,width:word.text==='Recall'?.005:.012,height:offBaseline?.005347:word.height},title];
  });
  const filtered=filterResearchTranslationOcrResult(raw,native.rects,[],native.viewport.width/native.viewport.height);
  if(extra)extra=filterResearchTranslationOcrResult(extra,native.rects,[],native.viewport.width/native.viewport.height);
  const pages=nativePages.map(sheet=>mergeResearchTranslationPage(sheet.page,sheet.text,sheet.page===7?[...(extra?[extra]:[]),filtered]:[]));
  await pdf.destroy();return {native,raw,filtered,pages,nativePages,extra};
 },{base64:fs.readFileSync('tmp/research-test-document.pdf').toString('base64'),prior,offBaseline,overlap,extra});
 save('page7-raw-source.json',{native:source.native,raw:source.raw});save(label+'-source.json',source);
 console.log('Captured actual native items and raw OCR: '+path.join(output,'page7-raw-source.json'));
 const seeded=await page.evaluate(async({pages,result,identity,nativePages,offBaseline,overlap,extra})=>{
  const {buildResearchTranslationBlocks}=await import('/lib/research-translation-blocks.ts');
  const {mergeResearchTranslationPage}=await import('/lib/research-translation-layout.ts');
  const {saveResearchOcrCache}=await import('/lib/research-ocr-cache.ts');
  const {saveResearchTranslationIdentity}=await import('/lib/research-translation-cache.ts');
  let fiber=document.querySelector('.rpv-page')[Object.keys(document.querySelector('.rpv-page')).find(key=>key.startsWith('__reactFiber'))],owner;
  for(;fiber;fiber=fiber.return){if(fiber.memoizedProps?.ownerId){owner=fiber.memoizedProps.ownerId;break;}}
  if(!owner)throw new Error('Actual reader owner scope not found');
  const paperId=new URL(location.href).searchParams.get('paper');
  const built=await buildResearchTranslationBlocks(pages,pages.length);
  if(overlap){
   if(extra)await saveResearchOcrCache(owner,paperId,extra);
   await saveResearchOcrCache(owner,paperId,{...result,...(extra?{region:{x:.161,y:.111,width:.688,height:.338}}:{}),words:result.words.filter(word=>word.line<19)});
   await saveResearchOcrCache(owner,paperId,{...result,region:{x:.16,y:.11,width:.69,height:.34},words:result.words.filter(word=>word.line>=19)});
  }else await saveResearchOcrCache(owner,paperId,result);
  // Unrelated pages keep their actual native prose and an explicit empty image
  // OCR fixture. Resume therefore exercises real preparation without running
  // another worker or acquiring additional model source blocks.
  for(let number=1;number<=pages.length;number++)if(number!==7)await saveResearchOcrCache(owner,paperId,{...result,page:number,text:'',words:[]});
  await saveResearchTranslationIdentity(owner,paperId,identity);
  const legacyResult=structuredClone(result);
  if(offBaseline)for(const word of legacyResult.words)if(word.text==='本'||word.text==='10')word.y=.296613;
  const legacyPages=nativePages.map(sheet=>mergeResearchTranslationPage(sheet.page,sheet.text,sheet.page===7?[...(extra?[extra]:[]),legacyResult]:[]));
  const legacyBuilt=offBaseline?await buildResearchTranslationBlocks(legacyPages,legacyPages.length):built;
  return {blocks:built.blocks,legacyBlocks:legacyBuilt.blocks,paperId};
 },{pages:source.pages,result:source.filtered,identity,nativePages:source.nativePages,offBaseline,overlap,extra:source.extra});
 // A fresh cache contains current Chinese output. The legacy case intentionally
 // stores unchanged English Recall/F1 titles to reproduce false completion.
 const cached=seeded.blocks.map(block=>({...block,translation:variant==='legacy'&&block.page===7&&block.flow==='image'&&/(?:Recall|F1) Comparison for/i.test(block.text.trim())?block.text:translate(block),continuityVersion:2}));
 assert.ok(cached.some(b=>b.page===7&&b.text.trim()===(offBaseline?'':'本 ')+'Recall Comparison for p300_fatigue_inventory_label'));
 assert.ok(cached.some(b=>b.page===7&&b.text.trim()===(offBaseline?'':'10 ')+'F1 Comparison for p300_fatigue_inventory_label'));
 if(offBaseline){assert.ok(source.filtered.words.some(w=>w.text==='本'));assert.ok(source.filtered.words.some(w=>w.text==='10'));}
 save(label+'-seeded-blocks.json',cached);
 const legacyIds=cached.filter(block=>block.page===7&&block.flow==='image'&&/(?:Recall|F1) Comparison for/i.test(block.text.trim())).map(block=>block.id);
 assert.equal(legacyIds.length,2,'fixture must retain the exact two lower chart titles');
 const oldNoisyTitles=seeded.legacyBlocks.filter(b=>b.page===7&&b.flow==='image'&&/(?:Recall|F1) Comparison for/i.test(b.text));
 const cacheRows=variant==='legacy'&&offBaseline?[...cached.filter(b=>!legacyIds.includes(b.id)),...oldNoisyTitles.map(b=>({...b,translation:/F1 Comparison/.test(b.text)?'10折F1比较':'图：召回率比较',continuityVersion:2}))]:cached;
 if(variant==='legacy'&&offBaseline){assert.equal(oldNoisyTitles.length,2);assert.ok(oldNoisyTitles.every(b=>!legacyIds.includes(b.id)),'Corrected source IDs must not reuse the old noisy title cache');}
 await page.evaluate(async({cached,identity})=>{
  const {saveResearchTranslationCache}=await import('/lib/research-translation-cache.ts');
  const node=document.querySelector('.rpv-page');let fiber=node[Object.keys(node).find(key=>key.startsWith('__reactFiber'))],owner;
  for(;fiber;fiber=fiber.return)if(fiber.memoizedProps?.ownerId){owner=fiber.memoizedProps.ownerId;break;}
  const paperId=new URL(location.href).searchParams.get('paper');
  for(let at=0;at<cached.length;at+=12)await saveResearchTranslationCache(owner,paperId,identity.cacheKey,cached.slice(at,at+12));
 },{cached:cacheRows,identity});
 await page.reload({waitUntil:'networkidle'});await settled();await go(7);await openTranslation();
 await page.waitForFunction(()=>document.querySelectorAll('.rpv-page-translation-region').length>5,null,{timeout:45000});
 const states=[];
 async function stable(){await settled();await page.waitForTimeout(350);}
 async function capture(stage){
  await stable();
  const snapshot=await page.evaluate(({stage,cached})=>{
   const host=document.querySelector('.rpv-page'),bounds=host.getBoundingClientRect();
   const rect=node=>{const b=node.getBoundingClientRect();return {x:(b.x-bounds.x)/bounds.width,y:(b.y-bounds.y)/bounds.height,width:b.width/bounds.width,height:b.height/bounds.height};};
   const nodes=selector=>[...document.querySelectorAll(selector)].map(node=>({...rect(node),text:node.textContent,id:node.dataset.blockId,wordKey:node.dataset.wordKey,style:node.getAttribute('style'),display:getComputedStyle(node).display}));
   const overlay=document.querySelector('.rpv-page-translation-overlay');let fiber=overlay?.[Object.keys(overlay||{}).find(key=>key.startsWith('__reactFiber'))],geometry;
   for(;fiber;fiber=fiber.return)if(fiber.memoizedProps?.geometry?.regions){geometry=fiber.memoizedProps.geometry;break;}
   const readerNode=document.querySelector('.rpv-viewer');fiber=readerNode?.[Object.keys(readerNode||{}).find(key=>key.startsWith('__reactFiber'))];let actualBlocks=[];
   for(;fiber;fiber=fiber.return)if(fiber.memoizedProps?.translationBlocks){actualBlocks=fiber.memoizedProps.translationBlocks;break;}
   const regions=nodes('.rpv-page-translation-region'),masks=nodes('.rpv-page-translation-mask'),native=nodes('.rpv-text-layer span'),ocr=nodes('.rpv-ocr-text-layer span');
   const titles=cached.filter(b=>b.page===7&&b.flow==='image'&&/Comparison for/i.test(b.text)).map(block=>({id:block.id,text:block.text,cachedTranslation:block.translation,actualBlock:actualBlocks.find(b=>b.id===block.id),regions:regions.filter(r=>r.id===block.id),masks:masks.filter(r=>r.id===block.id),coverage:geometry?.coverage[block.id],mapped:geometry?.regions.filter(r=>r.blockId===block.id),unmapped:geometry?.unmappedIds.includes(block.id)}));
   const assistant=document.querySelector('.research-assistant'),ab=assistant.getBoundingClientRect();
   const progress=document.querySelector('progress[aria-label="全文翻译进度"]');
   return {stage,scale:document.querySelector('.rpv-scale')?.textContent,page:{width:bounds.width,height:bounds.height},viewport:{width:innerWidth,height:innerHeight},assistant:{visible:!assistant.hidden,width:ab.width},progress:{value:progress?.value,max:progress?.max,text:document.querySelector('[aria-label="全文翻译控制"]')?.textContent},blockStates:actualBlocks.map(b=>({id:b.id,text:b.text,flow:b.flow,status:b.status,translation:b.translation})),titles,regions,masks,native,ocr,geometry,unmappedControl:document.querySelector('.rpv-page-translation-unmapped')?.textContent||''};
  },{stage,cached});
  states.push(snapshot);save(label+'-'+stage+'-geometry.json',snapshot);
  await page.locator('.rpv-viewport').evaluate(node=>{node.scrollTop=0;node.scrollLeft=0;});
  await page.screenshot({path:path.join(output,label+'-'+stage+'-top.png'),animations:'disabled'});
  await page.locator('.rpv-viewport').evaluate(node=>node.scrollTop=document.querySelector('.rpv-page').offsetHeight*.22);
  await page.screenshot({path:path.join(output,label+'-'+stage+'-lower-titles.png'),animations:'disabled'});
  console.log(JSON.stringify({stage,scale:snapshot.scale,assistant:snapshot.assistant,completed:snapshot.progress.value,total:snapshot.progress.max,pending:snapshot.blockStates.filter(b=>b.status!=='complete').map(b=>b.id),titles:snapshot.titles.map(t=>({id:t.id,regions:t.regions.length,masks:t.masks.length,coverage:t.coverage,unmapped:t.unmapped}))}));
  return snapshot;
 }
 async function assistant(width){
  if(!await page.locator('.research-assistant').isVisible()){
   const button=page.getByRole('button',{name:'AI 助读',exact:true});if(await button.isVisible())await button.click();else{await page.locator('.rpv-more-tools summary').click();await page.locator('.rpv-more-tools').getByRole('button',{name:'AI 助读',exact:true}).click();await page.keyboard.press('Escape');}
  }
  const sep=page.getByRole('separator',{name:'调整科研助手宽度',exact:true});await sep.focus();
  for(let n=0;n<30;n++){const current=Number(await sep.getAttribute('aria-valuenow'));if(current===width)break;await page.keyboard.press(current>width?'ArrowRight':'ArrowLeft');}
  await stable();assert.equal(await page.locator('.research-assistant').evaluate(n=>n.getBoundingClientRect().width),width);
 }
 async function zoom180(){
  // UI minus clamps at 30%; ten normal plus clicks then reach exactly 180%.
  for(let n=0;n<25&&await page.locator('.rpv-scale').textContent()!=='30%';n++){await page.getByRole('button',{name:'缩小论文',exact:true}).first().click();await settled();await page.waitForTimeout(30);}
  assert.equal(await page.locator('.rpv-scale').textContent(),'30%');
  for(let n=0;n<10;n++){await page.getByRole('button',{name:'放大论文',exact:true}).first().click();await settled();await page.waitForTimeout(30);}
  assert.equal(await page.locator('.rpv-scale').textContent(),'180%');
 }
 const initialState=await capture('fit-assistant-closed');
 assert.equal(calls.length,0,'Opening a cached translation must not call a model');
 if(overlap){assert.equal(initialState.titles.length,4);assert.ok(initialState.titles.every(t=>/^(?:Accuracy|Precision|Recall|F1) Comparison for/.test(t.text)));}
 if(variant==='fresh'){assert.equal(initialState.progress.value,initialState.progress.max,'All valid translations must retain completion');assert.ok(initialState.blockStates.every(b=>b.status==='complete'));}
 if(variant==='legacy'){
  const pending=initialState.blockStates.filter(b=>b.status!=='complete');
  assert.deepEqual(pending.map(b=>b.id).sort(),[...legacyIds].sort(),'Only the exact two copied natural-English cache rows must become pending');
  assert.equal(initialState.progress.value,initialState.progress.max-2);
  assert.ok(!initialState.progress.text.includes('全文文字翻译完成'));
  for(const title of initialState.titles.filter(t=>legacyIds.includes(t.id))){assert.equal(title.regions.length,0);assert.equal(title.masks.length,0);}
  const retained=new Map(initialState.blockStates.filter(b=>b.status==='complete').map(b=>[b.id,b.translation]));
  await page.getByRole('region',{name:'全文翻译控制',exact:true}).getByRole('button',{name:'继续翻译',exact:true}).click();
  await page.getByRole('region',{name:'全文翻译控制',exact:true}).getByText('全文文字翻译完成',{exact:true}).waitFor({timeout:45000});
  await page.waitForFunction(()=>!document.querySelector('.translation-control-actions button .animate-spin'));
  const repaired=await capture('legacy-two-title-repaired');
  assert.equal(calls.length,1,'The two stale titles need one bounded mocked translation request');
  assert.deepEqual(calls[0].blocks.map(b=>b.id).sort(),[...legacyIds].sort(),'Resume must translate exactly the two rejected cached titles');
  if(offBaseline){assert.ok(calls[0].blocks.every(b=>!/^\s*(?:本 |10 )/.test(b.text)),'Off-baseline ticks must never reach the model as title wording');assert.ok(!repaired.titles.some(t=>/10折|十折/.test(t.actualBlock?.translation||'')));}
  assert.equal(repaired.progress.value,repaired.progress.max);
  assert.ok(repaired.blockStates.every(b=>b.status==='complete'));
  for(const [id,translation] of retained)assert.equal(repaired.blockStates.find(b=>b.id===id)?.translation,translation,'Valid old translations must remain unchanged');
 }

 await assistant(320);await zoom180();await capture('zoom180-assistant320');
 // Hide only Chinese previews: original raster title bands must already have
 // been erased by their source masks. Then compare the untouched PDF pixels.
 const hidePreviews=await page.addStyleTag({content:'.rpv-page-translation-regions{visibility:hidden!important}'});
 const masked=await page.screenshot({path:path.join(output,label+'-CD-title-mask-proof.png'),animations:'disabled'});
 const hideOverlay=await page.addStyleTag({content:'.rpv-page-translation-overlay{visibility:hidden!important}'});
 const original=await page.screenshot({path:path.join(output,label+'-CD-title-source-reference.png'),animations:'disabled'});
 await hideOverlay.evaluate(n=>n.remove());await hidePreviews.evaluate(n=>n.remove());
 const pixelProof=await page.evaluate(async({original,masked})=>{
  const load=async b64=>{const image=new Image();image.src='data:image/png;base64,'+b64;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);return {canvas,ctx};};
  const before=await load(original),after=await load(masked),page=document.querySelector('.rpv-page').getBoundingClientRect(),viewport=document.querySelector('.rpv-viewport').getBoundingClientRect();
  return [{panel:'C',x:.205,y:.2957,width:.288,height:.010},{panel:'D',x:.55,y:.2957,width:.267,height:.010}].map(band=>{
   const x=Math.ceil(page.x+band.x*page.width),y=Math.ceil(page.y+band.y*page.height),right=Math.floor(page.x+(band.x+band.width)*page.width),bottom=Math.floor(page.y+(band.y+band.height)*page.height);
   if(x<viewport.x||right>viewport.right||y<viewport.y||bottom>viewport.bottom)return {panel:band.panel,visible:false};
   const a=before.ctx.getImageData(x,y,right-x,bottom-y).data,b=after.ctx.getImageData(x,y,right-x,bottom-y).data;let originalInk=0,remainingInk=0,darkRemaining=0;
   for(let at=0;at<a.length;at+=4){if(a[at]<250||a[at+1]<250||a[at+2]<250)originalInk++;if(b[at]<250||b[at+1]<250||b[at+2]<250)remainingInk++;if(Math.min(b[at],b[at+1],b[at+2])<140)darkRemaining++;}
   return {panel:band.panel,visible:true,originalInk,remainingInk,darkRemaining};
  });
 },{original:original.toString('base64'),masked:masked.toString('base64')});
 save(label+'-CD-title-pixel-proof.json',pixelProof);
 for(const band of pixelProof){assert.ok(band.visible,'Both lower chart titles must be visible in the test viewport');assert.ok(band.originalInk>20,'Original PDF must contain measurable English title ink');assert.ok(band.remainingInk<=3&&band.darkRemaining===0,'Original English title glyphs must be covered: '+JSON.stringify(band));}

 await assistant(600);await capture('zoom180-assistant600');
 await assistant(320);await capture('zoom180-restored320');
 await go(6);await go(7);await capture('zoom180-page-roundtrip');
 // Trigger actual native TextLayer replacement, then collect OCR span timing.
 await page.getByRole('button',{name:'放大论文',exact:true}).first().click();await stable();
 await page.getByRole('button',{name:'缩小论文',exact:true}).first().click();await capture('zoom180-text-layer-roundtrip');
 // Exercise measurement loss and recovery in this disposable context only.
 const hidden=await page.addStyleTag({content:'.rpv-ocr-text-layer span[data-translation-order="0"]{display:none!important}'});
 await page.setViewportSize({width:viewportWidth-1,height:viewportHeight});const hiddenState=await capture('ocr-span-hidden');assert.ok(hiddenState.unmappedControl);assert.ok(hiddenState.titles.some(t=>t.unmapped&&t.regions.length===0&&t.masks.length===0));
 await hidden.evaluate(node=>node.remove());await page.setViewportSize({width:viewportWidth,height:viewportHeight});const restoredState=await capture('ocr-span-restored');assert.ok(restoredState.titles.every(t=>!t.unmapped&&t.coverage===1));
 const violations=[];
 for(const state of states.filter(s=>!s.stage.includes('hidden')&&!(variant==='legacy'&&s.stage==='fit-assistant-closed'))){
  for(const title of state.titles){
   const same=title.actualBlock?.translation?.trim()===title.text.trim();
   if((same||title.regions.length!==1||title.masks.length<1||title.coverage!==1))violations.push({stage:state.stage,id:title.id,text:title.text,problem:'Chinese title lacks exactly one region/full coverage/source mask',regions:title.regions.length,masks:title.masks.length,coverage:title.coverage});
   if(same&&state.progress.text?.includes('全文文字翻译完成'))violations.push({stage:state.stage,id:title.id,text:title.text,problem:'unchanged English chart title is treated as completed'});
  }
  for(const block of cached.filter(b=>b.page===7))if(state.geometry&&!state.geometry.regions.some(r=>r.blockId===block.id)&&!state.geometry.unmappedIds.includes(block.id))violations.push({stage:state.stage,id:block.id,problem:'source block silently absent from geometry'});
 }
 assert.deepEqual(forbidden,[]);assert.deepEqual(remote,[]);assert.deepEqual(errors,[]);
 const report={label,variant,offBaseline,overlap,overlapFull,viewport:{width:viewportWidth,height:viewportHeight},passed:violations.length===0,violations,states:states.map(s=>({stage:s.stage,scale:s.scale,assistant:s.assistant,progress:s.progress,titles:s.titles})),mockTranslationCalls:calls.length,realModelCalls:0,pixelProof,forbidden,remote,errors};
 save(label+'-report.json',report);console.log(JSON.stringify({label,passed:report.passed,violations,output:path.join(output,label+'-report.json')}));
 assert.deepEqual(violations,[]);
}catch(error){await page.screenshot({path:path.join(output,label+'-failure.png'),fullPage:true}).catch(()=>{});save(label+'-failure.json',{message:error.message,stack:error.stack,errors,forbidden,remote,url:page.url(),body:await page.locator('body').innerText()});throw error;}finally{await browser.close();}
