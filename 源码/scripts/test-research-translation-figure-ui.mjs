import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_RESEARCH_ORIGIN||'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const output=path.resolve('tmp/research-translation-figure-ui');
fs.mkdirSync(output,{recursive:true});
const label=process.env.TRANSIGHT_FIGURE_LABEL||'current';
const viewportWidth=Number(process.env.TRANSIGHT_FIGURE_WIDTH||1395);
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:viewportWidth,height:900},storageState:'tmp/unified-ui-auth.json'});
const page=await context.newPage();
const calls=[],errors=[],forbidden=[],remote=[];
const identity={model:'mock-page-seven-figures',providerRevision:'figure-ui-r1',cacheKey:'research-translation-v1:'+'9'.repeat(64)};
const chineseTitle='基于P300疲劳量表标签，比较逻辑回归、线性判别分析和其他机器学习分类方法在语音疲劳检测任务中的完整实验结果';
function translate(block){
 if(block.text.length<220&&/Comparison for/i.test(block.text))return block.text.trim().split('\n').map(line=>(/^Precision/i.test(line)?'精确率':/^Recall/i.test(line)?'召回率':/^F1/i.test(line)?'F1得分':'准确率')+'比较：'+chineseTitle).join('；');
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
 const priorPath=path.join(output,'page7-raw-source.json');
 const fixturePath=path.resolve('scripts/fixtures/research-translation-figure-ocr.json');
 const rawPath=fs.existsSync(priorPath)?priorPath:fixturePath;
 const prior=fs.existsSync(rawPath)&&process.env.TRANSIGHT_FIGURE_RECOGNIZE!=='1'?JSON.parse(fs.readFileSync(rawPath,'utf8')):null;
 const source=await page.evaluate(async({base64,prior})=>{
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
  const filtered=filterResearchTranslationOcrResult(raw,native.rects,[],native.viewport.width/native.viewport.height);
  const pages=nativePages.map(sheet=>mergeResearchTranslationPage(sheet.page,sheet.text,sheet.page===7?[filtered]:[]));
  await pdf.destroy();return {native,raw,filtered,pages};
 },{base64:fs.readFileSync('tmp/research-test-document.pdf').toString('base64'),prior});
 save('page7-raw-source.json',{native:source.native,raw:source.raw});save(label+'-source.json',source);
 console.log('Captured actual native items and raw OCR: '+path.join(output,'page7-raw-source.json'));
 const seeded=await page.evaluate(async({pages,result,identity})=>{
  const {buildResearchTranslationBlocks}=await import('/lib/research-translation-blocks.ts');
  const {saveResearchOcrCache}=await import('/lib/research-ocr-cache.ts');
  const {saveResearchTranslationIdentity}=await import('/lib/research-translation-cache.ts');
  let fiber=document.querySelector('.rpv-page')[Object.keys(document.querySelector('.rpv-page')).find(key=>key.startsWith('__reactFiber'))],owner;
  for(;fiber;fiber=fiber.return){if(fiber.memoizedProps?.ownerId){owner=fiber.memoizedProps.ownerId;break;}}
  if(!owner)throw new Error('Actual reader owner scope not found');
  const paperId=new URL(location.href).searchParams.get('paper');
  const built=await buildResearchTranslationBlocks(pages,pages.length);
  await saveResearchOcrCache(owner,paperId,result);await saveResearchTranslationIdentity(owner,paperId,identity);
  return {blocks:built.blocks,paperId};
 },{pages:source.pages,result:source.filtered,identity});
 // Seed the same validated cache rows the mocked v2 model would return. This
 // keeps this visual test scoped to page seven, without OCR on nine other pages.
 const cached=seeded.blocks.map(block=>({...block,translation:translate(block),continuityVersion:2}));
 await page.evaluate(async({cached,identity})=>{
  const {saveResearchTranslationCache,loadResearchTranslationCache}=await import('/lib/research-translation-cache.ts');
  let fiber=document.querySelector('.rpv-page')[Object.keys(document.querySelector('.rpv-page')).find(key=>key.startsWith('__reactFiber'))],owner;
  for(;fiber;fiber=fiber.return){if(fiber.memoizedProps?.ownerId){owner=fiber.memoizedProps.ownerId;break;}}
  const paperId=new URL(location.href).searchParams.get('paper');
  for(let at=0;at<cached.length;at+=12)await saveResearchTranslationCache(owner,paperId,identity.cacheKey,cached.slice(at,at+12));
  const saved=await loadResearchTranslationCache(owner,paperId,identity.cacheKey);
  if(saved.filter(block=>block.page===7).some(block=>block.continuityVersion!==2))throw new Error('Current-context page-seven cache metadata was not retained');
 },{cached,identity});
 await page.reload({waitUntil:'networkidle'});await settled();await go(7);await openTranslation();
 await page.getByRole('region',{name:'全文翻译控制',exact:true}).getByText('全文文字翻译完成',{exact:true}).waitFor({timeout:15000});
 await page.waitForFunction(()=>document.querySelectorAll('.rpv-page-translation-region').length>5,null,{timeout:45000});
 await page.locator('.rpv-viewport').evaluate(node=>node.scrollTop=0);
 await page.screenshot({path:path.join(output,label+'-translated-top.png'),animations:'disabled'});
 const geometry=await page.evaluate(()=>{
  const host=document.querySelector('.rpv-page'),bounds=host.getBoundingClientRect();
  const rect=node=>{const b=node.getBoundingClientRect();return {x:(b.x-bounds.x)/bounds.width,y:(b.y-bounds.y)/bounds.height,width:b.width/bounds.width,height:b.height/bounds.height};};
  const nodes=selector=>[...document.querySelectorAll(selector)].map(node=>({...rect(node),text:node.textContent,blockId:node.dataset.blockId,fontSize:parseFloat(getComputedStyle(node.querySelector('p')||node).fontSize),overflow:node.dataset.overflow,scrollWidth:node.scrollWidth,clientWidth:node.clientWidth}));
  const overlay=document.querySelector('.rpv-page-translation-overlay');let fiber=overlay[Object.keys(overlay).find(key=>key.startsWith('__reactFiber'))],mappedGeometry;
  for(;fiber;fiber=fiber.return){if(fiber.memoizedProps?.geometry?.regions){mappedGeometry=fiber.memoizedProps.geometry;break;}}
  return {pageSize:{width:bounds.width,height:bounds.height},native:nodes('.rpv-text-layer span'),ocr:nodes('.rpv-ocr-text-layer span'),regions:nodes('.rpv-page-translation-region'),masks:nodes('.rpv-page-translation-mask'),unmapped:document.querySelector('.rpv-page-translation-unmapped')?.textContent||'',mappedGeometry};
 });
 await page.locator('.rpv-viewport').evaluate(node=>node.scrollTop=document.querySelector('.rpv-page').offsetHeight*.26);
 await page.screenshot({path:path.join(output,label+'-translated-middle.png'),animations:'disabled'});
 const hidePreviews=await page.addStyleTag({content:'.rpv-page-translation-regions{visibility:hidden!important}'});
 await page.screenshot({path:path.join(output,label+'-title-mask-proof-middle.png'),animations:'disabled'});
 await page.locator('.rpv-viewport').evaluate(node=>node.scrollTop=0);
 const titleMaskProof=await page.screenshot({path:path.join(output,label+'-title-mask-proof-top.png'),animations:'disabled'});
 const titleMaskPixels=await page.evaluate(async base64=>{
  const image=new Image();image.src='data:image/png;base64,'+base64;await image.decode();
  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  const page=document.querySelector('.rpv-page').getBoundingClientRect();
  // Actual figure title ink bands; exclude left axis ticks and stop above each
  // plot frame. No figure data belongs to these four white title backgrounds.
  const bands=[{panel:'A',x:.205,y:.1235,width:.295,height:.010},{panel:'B',x:.54,y:.1235,width:.295,height:.010},{panel:'C',x:.205,y:.2957,width:.288,height:.010},{panel:'D',x:.55,y:.2957,width:.267,height:.010}];
  return bands.map(band=>{const x=Math.ceil(Math.max(0,page.x+band.x*page.width)),y=Math.ceil(Math.max(0,page.y+band.y*page.height)),right=Math.floor(Math.min(canvas.width,page.x+(band.x+band.width)*page.width)),bottom=Math.floor(Math.min(canvas.height,page.y+(band.y+band.height)*page.height));if(right<=x||bottom<=y)return {panel:band.panel,visible:false};const data=ctx.getImageData(x,y,right-x,bottom-y).data;let nonwhite=0;const remaining=[];for(let at=0;at<data.length;at+=4)if(data[at]<250||data[at+1]<250||data[at+2]<250){nonwhite++;const px=x+at/4%(right-x),py=y+Math.floor(at/4/(right-x));remaining.push({x:px,y:py,pageX:(px-page.x)/page.width,pageY:(py-page.y)/page.height,gray:Math.min(data[at],data[at+1],data[at+2])});}return {panel:band.panel,visible:true,width:right-x,height:bottom-y,nonwhite,remaining};});
 },titleMaskProof.toString('base64'));
 save(label+'-title-mask-pixels.json',titleMaskPixels);
 const hideMasks=await page.addStyleTag({content:'.rpv-page-translation-overlay{visibility:hidden!important}'});
 const originalTickReference=await page.screenshot({path:path.join(output,label+'-original-title-reference.png'),animations:'disabled'});
 await hideMasks.evaluate(node=>node.remove());
 const tickPixels=await page.evaluate(async({original,masked})=>{
  const load=async base64=>{const image=new Image();image.src='data:image/png;base64,'+base64;await image.decode();const c=document.createElement('canvas');c.width=image.naturalWidth;c.height=image.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);return {c,ctx};};
  const before=await load(original),after=await load(masked),page=document.querySelector('.rpv-page').getBoundingClientRect();
  return [{panel:'A',x:.187,y:.1315,width:.015,height:.0075},{panel:'B',x:.5215,y:.1315,width:.015,height:.0075},{panel:'A algorithm labels',x:.22,y:.264,width:.26,height:.014},{panel:'B algorithm labels',x:.555,y:.264,width:.26,height:.014}].map(tick=>{
   const x=Math.ceil(Math.max(0,page.x+tick.x*page.width)),y=Math.ceil(Math.max(0,page.y+tick.y*page.height)),right=Math.floor(Math.min(before.c.width,page.x+(tick.x+tick.width)*page.width)),bottom=Math.floor(Math.min(before.c.height,page.y+(tick.y+tick.height)*page.height));if(right<=x||bottom<=y)return {panel:tick.panel,visible:false};
   const a=before.ctx.getImageData(x,y,right-x,bottom-y).data,b=after.ctx.getImageData(x,y,right-x,bottom-y).data;let originalInk=0,removedInk=0;const removed=[];for(let at=0;at<a.length;at+=4){const ink=a[at]<250||a[at+1]<250||a[at+2]<250;if(ink)originalInk++;if(ink&&b[at]>=250&&b[at+1]>=250&&b[at+2]>=250){removedInk++;const px=x+at/4%(right-x),py=y+Math.floor(at/4/(right-x));removed.push({x:px,y:py,pageX:(px-page.x)/page.width,pageY:(py-page.y)/page.height});}}return {panel:tick.panel,visible:true,originalInk,removedInk,removed};
  });
 },{original:originalTickReference.toString('base64'),masked:titleMaskProof.toString('base64')});
 save(label+'-axis-tick-pixels.json',tickPixels);
 if(viewportWidth>=1000){const clip=await page.locator('.rpv-page').evaluate(node=>{const b=node.getBoundingClientRect();return {x:b.x+b.width*.16,y:b.y+b.height*.115,width:b.width*.69,height:b.height*.047};});await page.screenshot({path:path.join(output,label+'-AB-mask-detail.png'),clip,animations:'disabled'});}
 await hidePreviews.evaluate(node=>node.remove());
 save(label+'-geometry.json',{...geometry,blocks:cached.filter(block=>block.page===7)});
 const violations=[],checks=[];
 for(const band of titleMaskPixels){
  if(!band.visible)continue;
  const remaining=new Set(band.remaining.map(pixel=>pixel.x+','+pixel.y));let largestComponent=0;
  while(remaining.size){const first=remaining.values().next().value;remaining.delete(first);const queue=[first];let size=0;while(queue.length){const [x,y]=queue.pop().split(',').map(Number);size++;for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){const key=(x+dx)+','+(y+dy);if(remaining.delete(key))queue.push(key);}}largestComponent=Math.max(largestComponent,size);}
  // OCR and canvas glyph edges differ by fractions of a pixel. Permit at most
  // three connected light-gray antialias pixels, never dark/readable Latin.
  // Extending this first-word mask to erase that tiny residue would remove the
  // actual axis tick directly below it; graph data pixels have zero tolerance.
  if(band.nonwhite>3||largestComponent>3||band.remaining.some(pixel=>pixel.gray<140))violations.push('Original English title glyphs remain in panel '+band.panel+' ('+band.nonwhite+' nonwhite pixels)');
 }
 for(const tick of tickPixels)if(tick.visible&&tick.removedInk)violations.push('Title mask removes '+tick.removedInk+' original pixels of the '+tick.panel+' 1.0 axis tick');
 checks.push('original chart-title glyphs are covered with at most three isolated light-gray antialias pixels; original A/B axis tick ink is completely preserved');
 const pageBlocks=cached.filter(block=>block.page===7),titles=pageBlocks.filter(block=>block.flow==='image'&&/Comparison for/i.test(block.text));
 if(titles.length!==4)violations.push('The four chart titles must be four independent translation blocks; found '+titles.length);
 for(const block of titles){
  if((block.text.match(/Comparison for/gi)||[]).length!==1)violations.push('A title block spans separate chart panels: '+block.text.trim());
  const regions=geometry.regions.filter(region=>region.blockId===block.id);
  if(regions.length!==1)violations.push('A title translation must have one independently fitted panel region: '+block.id);
  for(const region of regions){
   const panel=region.x<.5?'left':'right';
   if(panel==='left'&&region.x+region.width>.505)violations.push('A/C title crosses the neighbouring B/D panel label');
   if(panel==='right'&&region.x<.525)violations.push('B/D title crosses its panel label');
   if(region.scrollWidth>region.clientWidth+1)violations.push('Title content overflows its measured horizontal region');
  }
  const displayed=regions.map(region=>region.text.replace(/…$/,'')).join('');
  if(displayed!==block.translation)violations.push('A complete chart title was lost or duplicated between fitted regions');
  const region=page.locator('.rpv-page-translation-region[data-block-id="'+block.id+'"]').first();
  if(await region.count()){
   await page.evaluate(()=>getSelection()?.removeAllRanges());await region.click();
   const dialog=page.getByRole('dialog',{name:'当前译段中英对照',exact:true});await dialog.waitFor();
   assert.equal((await dialog.locator('[lang="en"]').textContent()).trim(),block.text.trim(),'An image title must not inherit unrelated body or chart text in its dialog');
   assert.equal(await dialog.locator('[lang="zh-CN"]').textContent(),block.translation,'The complete long title remains readable beyond the fitted preview');
   if(/^Recall/.test(block.text.trim()))await page.screenshot({path:path.join(output,label+'-recall-title-dialog.png'),animations:'disabled'});
   await page.keyboard.press('Escape');
  }
 }
 checks.push('every metric title has an independent panel block, bounded fitted region, and complete dialog text');
 if(source.filtered.words.some(word=>/\p{Script=Han}/u.test(word.text)))violations.push('Plot strokes were retained as Chinese OCR source labels');
 const noisy=geometry.regions.filter(region=>region.y>.135&&region.y<.44&&/^[\p{Script=Han}]…?$/u.test(region.text.trim())&&region.fontSize>geometry.pageSize.width*.014);
 if(noisy.length)violations.push('A large one-character Chinese label overlays plot data');
 checks.push('actual graphic strokes never become large Chinese labels over plot data');
 const mapped=geometry.mappedGeometry;
 assert.ok(mapped,'Read the actual app overlay geometry rather than a second test-only map');
 const normalizeVerbatim=text=>text.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
 const verbatim=pageBlocks.filter(block=>normalizeVerbatim(block.text)===normalizeVerbatim(block.translation));
 const algorithms=verbatim.filter(block=>block.flow==='image'&&/^(?:(?:LR|LDA|KNN|CART|NB|SVM|MLP)\s*)+$/.test(block.text.trim()));
 assert.ok(algorithms.length>=8,'The actual four plots retain their unchanged algorithm abbreviations');
 for(const block of verbatim){
  if(geometry.regions.some(region=>region.blockId===block.id)||geometry.masks.some(mask=>mask.blockId===block.id))violations.push('Unchanged source was covered or typeset again: '+block.id);
 }
 checks.push('unchanged algorithm labels and citation/header codes keep original PDF pixels without translation masks or replacement text');
 for(const block of pageBlocks){
  const regions=mapped.regions.filter(region=>region.blockId===block.id),unmapped=mapped.unmappedIds.includes(block.id);
  if(!regions.length&&!unmapped)violations.push('Source silently disappeared: '+block.id);
  if(unmapped&&!geometry.unmapped)violations.push('Unmapped source has no visible entry: '+block.id);
  if(regions.length&&mapped.coverage[block.id]!==1)violations.push('Partly located source was covered without full geometry: '+block.id);
 }
 checks.push('every translated source block has full measured source coverage or a visible unmapped entry');
 const cortisol=pageBlocks.find(block=>/Cortisol is a steroid hormone/.test(block.text)&&/and stress\s*$/.test(block.text));
 assert.ok(cortisol,'The exact left-column cortisol paragraph remains available');
 const cortisolRegion=page.locator('.rpv-page-translation-region[data-block-id="'+cortisol.id+'"]').first();
 await cortisolRegion.click();const cortisolDialog=page.getByRole('dialog',{name:'当前译段中英对照',exact:true});await cortisolDialog.waitFor();
 const joined=(await cortisolDialog.locator('[lang="en"]').textContent()).replace(/\s+/g,' ').trim();
 assert.match(joined,/and stress \(Fan et al\., 2019; Pulopulos et al\., 2020\)/);
 assert.equal((joined.match(/Cortisol is a steroid hormone/g)||[]).length,1);
 assert.equal((joined.match(/Fan et al\., 2019/g)||[]).length,1);
 assert.match(joined,/based on vocal information\.$/);
 assert.doesNotMatch(joined,/Speech contains substantial information|Frontiers in Cell|frontiersin\.org/);
 await page.screenshot({path:path.join(output,label+'-cross-column-cortisol-dialog.png'),animations:'disabled'});
 await page.keyboard.press('Escape');
 checks.push('the clicked cortisol paragraph includes the right-column stress citation exactly once and excludes the following Speech paragraph and page furniture');
 // Exercise the real app's missing-geometry fallback with an unmeasurable OCR
 // span. Source and cache stay unchanged; only this disposable test page hides
 // one measurement span before a normal viewer resize recomputes geometry.
 const hidden=await page.addStyleTag({content:'.rpv-ocr-text-layer span:first-child{display:none!important}'});
 await page.setViewportSize({width:viewportWidth-1,height:900});await settled();
 const unmappedButton=page.locator('.rpv-page-translation-unmapped');await unmappedButton.waitFor({timeout:15000});
 await unmappedButton.click();
 const unmappedDialog=page.getByRole('dialog',{name:'当前译段中英对照',exact:true});await unmappedDialog.waitFor();
 assert.match(await unmappedDialog.locator('[lang="en"]').textContent(),/Comparison for/i);
 assert.match(await unmappedDialog.locator('[lang="zh-CN"]').textContent(),/完整实验结果/);
 await page.screenshot({path:path.join(output,label+'-unmapped-source-dialog.png'),animations:'disabled'});
 await page.keyboard.press('Escape');await hidden.evaluate(node=>node.remove());
 await page.setViewportSize({width:viewportWidth,height:900});await settled();
 await unmappedButton.waitFor({state:'detached',timeout:15000});
 checks.push('an unmeasurable title keeps its original pixels and exposes full source/translation through a visible unmapped control, then recovers after resize');
 assert.deepEqual(forbidden,[]);assert.deepEqual(remote,[]);assert.deepEqual(errors,[]);
 const report={passed:violations.length===0,label,viewportWidth,checks,violations,titleMaskPixels,axisTickPixels:tickPixels,nativeItems:source.native.content.items.length,rawWords:source.raw.words.length,filteredWords:source.filtered.words.length,regions:geometry.regions.length,unmapped:geometry.unmapped,mockTranslationCalls:calls.length,realModelCalls:0,errors,remoteRequests:remote};
 save(label+'-report.json',report);console.log(JSON.stringify(report));
 if(process.env.TRANSIGHT_FIGURE_CAPTURE_ONLY!=='1')assert.deepEqual(violations,[]);
}catch(error){await page.screenshot({path:path.join(output,label+'-failure.png'),fullPage:true}).catch(()=>{});save(label+'-failure.json',{message:error.message,stack:error.stack,errors,forbidden,remote,url:page.url(),body:await page.locator('body').innerText()});throw error;}finally{await browser.close();}
