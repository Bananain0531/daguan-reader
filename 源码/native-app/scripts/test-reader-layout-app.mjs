// Real App + all mode styles. Only synthetic documents/cache; no paid AI calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const output=path.join(app,'test-results/reader-layout-app');fs.mkdirSync(output,{recursive:true});
const checks=[],errors=[],external=[],geometries=[];
let server,browser,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function syntheticPdf(){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for(let p=1;p<=3;p++){
    const lines=[`Synthetic research page ${p}`,...Array.from({length:20},(_,i)=>`Page ${p} line ${i+1}: Readers can compare this passage and move the paper.`)];
    const stream='BT /F1 12 Tf 40 750 Td 25 TL '+lines.map((line,i)=>(i?'T* ':'')+`(${line}) Tj`).join('\n')+' ET';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length+2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let value='%PDF-1.4\n',offsets=[0];
  objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(value));value+=`${i+1} 0 obj\n${object}\nendobj\n`;});
  const start=Buffer.byteLength(value);value+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(value).toString('base64');
}
function report(status,error){fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status,checks,errors,external,geometries,error,scope:'Production App and global styles; synthetic local books/PDF and seeded translation cache; real pointer/keyboard input.'},null,2));}
async function check(name,run){await run();checks.push(name);console.log('PASS '+name);report('RUNNING');}
async function settledPdf(n){await page.waitForFunction(n=>{const host=document.querySelector('.rpv-page');return host?.getAttribute('aria-busy')==='false'&&host.querySelector(`[aria-label="论文第 ${n} 页可选文字"] span`);},n);}
async function rect(selector){return page.locator(selector).first().boundingBox();}
async function dragPaper(selector,footer,mode){
  const before=await rect(selector),foot=await rect(footer),handle=page.getByRole('slider',{name:'左右移动阅读页',exact:true});
  const box=await handle.boundingBox();assert.ok(box,mode+' drag handle');
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2-65,box.y+box.height/2,{steps:12});await page.mouse.up();await pause(60);
  const after=await rect(selector),afterFooter=await rect(footer);geometries.push({mode,before,after,footer:afterFooter});
  assert.ok(after.x<before.x-15,JSON.stringify({mode,before,after}));assert.ok(Math.abs(after.y-before.y)<1);assert.ok(Math.abs(foot.y-afterFooter.y)<1);
  await page.screenshot({path:path.join(output,mode+'-dragged.png')});
  await page.getByRole('button',{name:'阅读页居中',exact:true}).click();const reset=await rect(selector);assert.ok(Math.abs(reset.x-before.x)<2,JSON.stringify({mode,before,reset}));
}
async function selectText(selector){
  const ready=await page.waitForFunction(selector=>{
    const el=[...document.querySelectorAll(selector)].find(n=>n.textContent.length>45&&n.getBoundingClientRect().height>0);
    if(!el)return false;
    function at(offset){const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node;while(node=walker.nextNode()){if(offset<node.length){const range=document.createRange();range.setStart(node,offset);range.setEnd(node,offset+1);const r=[...range.getClientRects()].find(r=>r.width>0);return {x:r.left+1,y:r.top+r.height/2};}offset-=node.length;}throw Error('Text offset missing');}
    return {a:at(3),b:at(37)};
  },selector);
  const points=await ready.jsonValue();await ready.dispose();
  await page.mouse.move(points.a.x,points.a.y);await page.mouse.down();await page.mouse.move(points.b.x,points.b.y,{steps:12});await page.mouse.up();assert.ok((await page.evaluate(()=>getSelection()?.toString().trim())).length>10);
}
try{
  server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1600,height:1000}});page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  await page.evaluate(async({root,pdf})=>{
    const base='/@fs/'+root,db=await import(base+'/lib/local-data/database.ts'),disk=await import(base+'/lib/local-data/disk-library.ts'),en=await import(base+'/lib/local-data/library.ts'),zh=await import(base+'/lib/local-data/chinese.ts'),research=await import(base+'/lib/research-storage.ts');
    const owner='reader-layout-app-'+crypto.randomUUID();
    const english={id:'layout-english',title:'Movable English page',author:'Synthetic',format:'TXT',chapters:[{id:'one',title:'Page placement',paragraphs:['The original paragraph remains selectable after moving the reading page. '.repeat(150)]}]};
    const chinese={id:'layout-chinese',title:'可移动中文纸页',author:'合成样本',format:'TXT',chapters:[{id:'one',title:'纸页位置',paragraphs:['移动纸页之后，仍然可以选择原文，翻页按钮保持原来的位置。'.repeat(150)]}]};
    await en.saveLocalBook(owner,english,new Blob(['synthetic en']));await zh.saveLocalChineseBook(owner,chinese,new Blob(['synthetic zh']));
    const bytes=Uint8Array.from(atob(pdf),c=>c.charCodeAt(0)),paper=await research.importResearchPaper(owner,new File([bytes],'Movable research.pdf',{type:'application/pdf'}));
    // Extract and partition with the production PDF/translation helpers so cache IDs match the viewer.
    const pdfjs=await import(base+'/node_modules/pdfjs-dist/legacy/build/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs?v=legacy-'+pdfjs.version;
    const document=await pdfjs.getDocument({data:bytes.slice(),useSystemFonts:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/'}).promise,layout=await import(base+'/lib/research-translation-layout.ts'),blocks=await import(base+'/lib/research-translation-blocks.ts'),cache=await import(base+'/lib/research-translation-cache.ts'),config=await import(base+'/lib/local-assist/connection.ts'),identityModule=await import(base+'/lib/research-translation-service.ts');
    const pages=[];for(let n=1;n<=document.numPages;n++){const sheet=await document.getPage(n),content=await sheet.getTextContent();pages.push({page:n,text:layout.researchTranslationPageText(content.items.filter(item=>'str'in item),sheet.getViewport({scale:1}).width)});}await document.destroy();
    const identity=await identityModule.researchTranslationIdentity(await config.localProviderConfig(owner,'research-identity')),source=await blocks.buildResearchTranslationBlocks(pages,3);
    await cache.saveResearchTranslationIdentity(owner,paper.id,identity);for(let i=0;i<source.blocks.length;i+=12)await cache.saveResearchTranslationCache(owner,paper.id,identity.cacheKey,source.blocks.slice(i,i+12).map(block=>({...block,translation:`第${block.page}页对照译文：读者可以对照原文阅读，并自由调整阅读页面的位置。`,continuityVersion:2})));
    window.__layoutApp={owner,db,english,chinese,paper,identity};disk.useBrowserLibrary(owner);
  },{root:reader,pdf:syntheticPdf()});
  await page.getByRole('button',{name:'阅读 Movable English page',exact:true}).click();await page.locator('.paged-reader-paper').waitFor();
  await check('English paper moves horizontally with a real drag; fixed navigation and text selection remain usable',async()=>{await dragPaper('.paged-reader-paper','.paged-reader-footer','english');await selectText('.paged-reader-stack p[data-paged-paragraph]');});
  await page.getByRole('button',{name:'返回书架',exact:true}).click();await page.locator('nav[aria-label="阅读模式"] a[href="/chinese"]').click();await page.getByRole('button',{name:'阅读 可移动中文纸页',exact:true}).click();await page.locator('.paged-reader-paper').waitFor();
  await check('Chinese uses the same paper drag and reset controls without intercepting original-text selection',async()=>{await dragPaper('.paged-reader-paper','.paged-reader-footer','chinese');await selectText('.paged-reader-stack p[data-paged-paragraph]');});
  await page.getByRole('button',{name:'返回中文书架',exact:true}).click();await page.locator('nav[aria-label="阅读模式"] a[href="/research"]').click();await page.locator('.research-shelf-open').filter({hasText:'Movable research'}).click();await settledPdf(1);
  await check('Research PDF uses the same horizontal drag and contextual cross-page selection',async()=>{
    await page.getByRole('button',{name:'缩小论文',exact:true}).first().click();await page.waitForFunction(()=>document.querySelector('.rpv-page')?.getBoundingClientRect().width<1470);await settledPdf(1);await dragPaper('.rpv-page','.rpv-pagination','research');const footer=page.locator('.rpv-pagination');assert.equal(await footer.getByRole('button',{name:'跨页选择',exact:true}).count(),0);assert.equal(await page.locator('.rpv-toolbar').getByRole('button',{name:/跨页/}).count(),0);
    await selectText('.rpv-original-pane .rpv-text-layer span');assert(await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'跨页选择',exact:true}).isVisible());
  });

  await check('Chinese and English document panes resize and operate independently in the production App',async()=>{
    await page.getByRole('button',{name:'翻译',exact:true}).click();
    await page.getByRole('button',{name:'全文翻译',exact:true}).click();
    const translated=page.getByLabel('中文译本文档',{exact:true});await translated.waitFor();
    await translated.getByText('第1页对照译文：',{exact:false}).first().waitFor();
    async function pair(){
      const geometry=await page.waitForFunction(()=>{
        const translated=document.querySelector('.rpv-translated-page[aria-busy="false"] canvas');
        const original=document.querySelector('.rpv-page[aria-busy="false"] canvas');
        const chineseRegions=document.querySelectorAll('.rpv-comparison-pane .rpv-page-translation-region').length;
        if(!translated?.width||!original?.width||!chineseRegions)return false;
        const shape=element=>{const b=element.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height,right:b.right,bottom:b.bottom};};
        return {left:shape(document.querySelector('.rpv-comparison-pane')),right:shape(document.querySelector('.rpv-original-pane')),chinese:shape(translated.parentElement),english:shape(original.parentElement),chineseRegions,englishRegions:document.querySelectorAll('.rpv-original-pane .rpv-page-translation-region').length};
      });
      const g=await geometry.jsonValue();
      await geometry.dispose();
      assert.ok(g.left.width>200&&g.right.width>200,JSON.stringify(g));assert.ok(g.left.right<=g.right.x+1,JSON.stringify(g));assert.ok(g.chineseRegions>0);assert.equal(g.englishRegions,0);assert.equal(await page.locator('.research-comparison-source').count(),0);return g;
    }
    const initial=await pair();
    const divider=page.getByRole('separator',{name:'调整双文档宽度',exact:true}),handle=await divider.boundingBox();
    await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(handle.x+110,handle.y+handle.height/2,{steps:12});await page.mouse.up();await pause(150);
    const resized=await pair();assert.ok(resized.left.width>initial.left.width+50,JSON.stringify({initial,resized}));assert.ok(resized.right.width<initial.right.width-50);
    await divider.focus();await page.keyboard.press('Home');await pause(100);await divider.press('End');await pause(100);await divider.press('ArrowLeft');
    // Each page control affects only its own document.
    await page.getByRole('button',{name:'中文译本下一页',exact:true}).click();await translated.getByText('第2页对照译文：',{exact:false}).first().waitFor();assert.equal(await page.getByRole('spinbutton',{name:'论文页码',exact:true}).inputValue(),'1');
    await page.getByRole('button',{name:'中文译本上一页',exact:true}).click();await translated.getByText('第1页对照译文：',{exact:false}).first().waitFor();
    await page.getByRole('button',{name:'论文下一页',exact:true}).click();await settledPdf(2);assert.equal(await page.getByRole('spinbutton',{name:'中文译本页码',exact:true}).inputValue(),'1');
    const rightScroll=await page.locator('.rpv-original-viewport').evaluate(el=>el.scrollTop);
    const left=await rect('.rpv-comparison-viewport');await page.mouse.move(left.x+left.width*.5,left.y+left.height*.5);await page.keyboard.down('Alt');await page.mouse.wheel(0,200);await page.keyboard.up('Alt');await pause(150);assert.equal(await page.locator('.rpv-original-viewport').evaluate(el=>el.scrollTop),rightScroll);
    await page.getByRole('button',{name:'收起译文对照',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.rpv-comparison-viewport')||!document.querySelector('.rpv-comparison-viewport').getBoundingClientRect().height);await page.getByRole('button',{name:'展开译文对照',exact:true}).click();await translated.getByText('第1页对照译文：',{exact:false}).first().waitFor();await pair();
    for(const width of [1600,1366,1200,1000]){await page.setViewportSize({width,height:width===1200?820:900});await pause(150);await pair();await page.screenshot({path:path.join(output,'research-comparison-'+width+'.png')});}
    geometries.push({mode:'independent-document-pair',initial,resized});
    assert.equal(await page.evaluate(async()=>{const {db,owner}=__layoutApp;return (await db.localList(owner,'ai:ledger:')).length;}),0);
  });
  await check('A long Chinese passage opens completely inside its own document pane and follows window resize',async()=>{
    await page.setViewportSize({width:1600,height:900});await settledPdf(2);await pause(100);
    await page.locator('.rpv-comparison-pane .rpv-page-translation-overflow-summary').click();const dialog=page.getByRole('dialog',{name:'当前译段中英对照',exact:true});await dialog.waitFor();assert.ok((await dialog.locator('p[lang="zh-CN"]').textContent()).includes('自由调整阅读页面的位置'));
    for(const width of [1600,1200]){
      await page.setViewportSize({width,height:900});
      await page.waitForFunction(()=>{
        const a=document.querySelector('.rpv-page-translation-dialog')?.getBoundingClientRect();
        const b=document.querySelector('.rpv-comparison-viewport')?.getBoundingClientRect();
        return a?.height>0&&b?.height>0&&a.x>=b.x&&a.right<=b.right+1&&a.y>=b.y&&a.bottom<=b.bottom+1;
      });
    }
    await page.screenshot({path:path.join(output,'research-pair-full-passage.png')});await dialog.getByRole('button',{name:'关闭译段对照',exact:true}).click();
  });
  await check('At 1000 pixels, the open research assistant leaves all bottom navigation reachable beside the comparison',async()=>{
    await page.setViewportSize({width:1600,height:900});await page.getByRole('separator',{name:'调整双文档宽度',exact:true}).press('Enter');await pause(150);await page.getByRole('button',{name:'论文适应宽度',exact:true}).click();await settledPdf(2);await page.setViewportSize({width:1000,height:900});await pause(150);await settledPdf(2);
    await selectText('.rpv-original-pane .rpv-text-layer span');await page.getByRole('button',{name:'AI 助读',exact:true}).click();await page.getByLabel('科研助手',{exact:true}).waitFor();await pause(100);
    const assistant=await rect('.research-assistant'),footer=await rect('.rpv-pagination');assert.ok(assistant.y+assistant.height<=footer.y+1,JSON.stringify({assistant,footer}));
    await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'跨页选择',exact:true}).click();await page.locator('.rpv-pagination').getByRole('button',{name:'论文下一页',exact:true}).click();await settledPdf(3);
    await page.locator('.rpv-pagination').getByRole('button',{name:'论文上一页',exact:true}).click();await settledPdf(2);await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'结束接续',exact:true}).click();await page.screenshot({path:path.join(output,'research-comparison-assistant-1000.png')});await page.getByRole('button',{name:'收起科研助手',exact:true}).click();
  });
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);report('PASS');
}catch(error){await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await server?.close();}
