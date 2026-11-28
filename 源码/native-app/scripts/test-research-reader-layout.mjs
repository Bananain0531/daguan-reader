// Production App and global CSS; real mouse input, synthetic PDF only, no paid AI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const app=path.resolve(import.meta.dirname,'..'),root=path.resolve(app,'..').replaceAll('\\','/');
const output=path.join(app,'test-results/research-reader-layout');fs.mkdirSync(output,{recursive:true});
const checks=[],errors=[],external=[],geometry=[];let server,browser,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function syntheticPdf(){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for(let p=1;p<=2;p++){
    const lines=[`Synthetic page ${p}`,...Array.from({length:20},(_,i)=>`Page ${p} line ${i+1}: The original evidence stays selectable after moving the paper.`)];
    const stream='BT /F1 12 Tf 40 750 Td 25 TL '+lines.map((line,i)=>(i?'T* ':'')+`(${line}) Tj`).join('\n')+' ET';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length+2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let value='%PDF-1.4\n',offsets=[0];objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(value));value+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const start=Buffer.byteLength(value);value+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;return Buffer.from(value);
}
function report(status,error){fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status,checks,errors,external,geometry,error,scope:'Real ResearchReader/App, local synthetic PDF, actual mouse selections and pan gestures.'},null,2));}
async function check(name,run){await run();checks.push(name);console.log('PASS '+name);report('RUNNING');}
async function settled(n,side='right'){
  await page.waitForFunction(({n,side})=>{const pane=document.querySelector(side==='left'?'.rpv-comparison-pane':'.rpv-original-pane'),paper=pane?.querySelector(side==='left'?'.rpv-translated-page':'.rpv-page');return paper?.getAttribute('aria-busy')==='false'&&paper.querySelector('canvas')?.dataset.renderedPage===String(n);},{n,side});await pause(100);
}
async function waitForStored(predicate){for(let i=0;i<150;i++){const value=await stored();if(predicate(value))return value;await pause(100);}throw Error('Timed out waiting for saved local paper');}
const paneSelector=side=>side==='left'?'.rpv-comparison-pane':'.rpv-original-pane';
async function paneState(side){return page.locator(paneSelector(side)).evaluate(el=>{const v=el.querySelector('.rpv-viewport'),paper=el.querySelector('.rpv-translated-page,.rpv-page'),canvas=paper?.querySelector('canvas'),bar=el.querySelector('[role="scrollbar"]');const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right};};return {pane:rect(el),viewport:rect(v),paper:rect(paper),scrollTop:v.scrollTop,scrollLeft:v.scrollLeft,scrollHeight:v.scrollHeight,scrollWidth:v.scrollWidth,page:Number(canvas?.dataset.renderedPage),canvasWidth:canvas?.width,canvasHeight:canvas?.height,bar:bar?{...rect(bar),left:bar.scrollLeft,max:bar.scrollWidth-bar.clientWidth,value:Number(bar.getAttribute('aria-valuenow')),valueMax:Number(bar.getAttribute('aria-valuemax'))}:null};});}
async function wheelPane(side,delta=240){
  const viewport=await page.locator(paneSelector(side)+' .rpv-viewport').boundingBox();
  // Wheel over the native vertical scrollbar to scroll outside the PDF surface.
  await page.mouse.move(viewport.x+viewport.width-3,viewport.y+viewport.height*.55);
  await page.mouse.wheel(0,delta);
  await pause(200);
}
function pointOnPaper({paper,viewport}){
  const xStart=Math.max(paper.x,viewport.x),yStart=Math.max(paper.y,viewport.y);
  const xEnd=Math.min(paper.right,viewport.right),yEnd=Math.min(paper.bottom,viewport.bottom);
  return {x:Math.round(xStart+(xEnd-xStart)*.38),y:Math.round(yStart+(yEnd-yStart)*.42)};
}
async function zoomPane(side,delta){
  const before=await paneState(side);
  const point=pointOnPaper(before);
  await page.mouse.move(point.x,point.y);
  await page.mouse.wheel(0,delta);
  const selector=paneSelector(side)+' '+(side==='left'?'.rpv-translated-page':'.rpv-page');
  await page.waitForFunction(({selector,width,direction})=>{
    const paper=document.querySelector(selector);
    return paper&&(paper.getBoundingClientRect().width-width)*direction>4;
  },{selector,width:before.paper.width,direction:-Math.sign(delta)},{timeout:5000});
  await page.waitForFunction(selector=>!document.querySelector(selector)?.closest('.rpv-viewport')?.hasAttribute('data-pinch-zoom'),selector);
  await settled(before.page,side);
  return {before,after:await paneState(side),point};
}
function assertZoomAnchor({before,after,point}){
  const afterX=after.paper.x+(point.x-before.paper.x)*after.paper.width/before.paper.width;
  const afterY=after.paper.y+(point.y-before.paper.y)*after.paper.height/before.paper.height;
  assert.ok(Math.abs(afterX-point.x)<=4&&Math.abs(afterY-point.y)<=4,JSON.stringify({point,afterX,afterY}));
}
async function dragScrollbar(side,delta){const bar=page.getByRole('scrollbar',{name:side==='left'?'中文译本横向滚动条':'英文原版横向滚动条',exact:true});const m=await bar.evaluate(el=>{const r=el.getBoundingClientRect(),track=el.clientWidth;return {x:r.x,y:r.y,height:r.height,track,content:el.scrollWidth,offset:el.scrollLeft};});assert.ok(m.content>m.track+20,'A zoomed page must expose a horizontal scrollbar');const thumb=Math.max(20,m.track*m.track/m.content),x=m.x+(m.offset/(m.content-m.track))*(m.track-thumb)+thumb/2;await page.mouse.move(x,m.y+m.height-7);await page.mouse.down();await page.mouse.move(x+delta,m.y+m.height-7,{steps:16});await page.mouse.up();await pause(140);}

async function snapshot(){return page.evaluate(()=>{const read=s=>{const r=document.querySelector(s).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};const viewport=document.querySelector('.rpv-viewport'),style=getComputedStyle(viewport);return {paper:read('.rpv-page'),viewport:read('.rpv-viewport'),footer:read('.rpv-pagination'),paddingLeft:parseFloat(style.paddingLeft),paddingRight:parseFloat(style.paddingRight),offset:Number(document.querySelector('[role="slider"][aria-label="左右移动阅读页"]').getAttribute('aria-valuenow'))};});}
async function pan(dx){const handle=page.getByRole('slider',{name:'左右移动阅读页',exact:true}),r=await handle.boundingBox();await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.mouse.move(r.x+r.width/2+dx,r.y+r.height/2,{steps:16});await page.mouse.up();await pause(60);}
async function selectLine(index=1,start=0,end=39){
  // Ranges are used only to read glyph coordinates; the browser selection is made by the mouse.
  const points=await (await page.waitForFunction(({index,start,end})=>{
    const nodes=[...document.querySelectorAll('.rpv-original-pane .rpv-page > .rpv-text-layer span')];
    const line=nodes.filter(node=>node.textContent.length>45&&node.getBoundingClientRect().width>0)[index];
    if(!line)return null;
    function at(offset){
      const walker=document.createTreeWalker(line,NodeFilter.SHOW_TEXT);
      for(let node=walker.nextNode();node;node=walker.nextNode()){
        if(offset>=node.length){offset-=node.length;continue;}
        const range=document.createRange();range.setStart(node,offset);range.setEnd(node,offset+1);
        const rect=[...range.getClientRects()].find(r=>r.width>0&&r.height>0);
        return rect?{x:rect.left+.5,y:rect.top+rect.height/2}:null;
      }
    }
    const a=at(start),b=at(end);
    const hitsLine=point=>point&&line.contains(document.elementFromPoint(point.x,point.y));
    return hitsLine(a)&&hitsLine(b)?{a,b}:null;
  },{index,start,end},{timeout:5000})).jsonValue();
  await page.mouse.move(points.a.x,points.a.y);await page.mouse.down();await page.mouse.move(points.b.x,points.b.y,{steps:16});await page.mouse.up();await pause(100);
  const source=await page.evaluate(()=>{const selection=window.getSelection(),host=document.querySelector('.rpv-original-pane .rpv-page');return {text:selection?.toString().replace(/\s+/g,' ').trim()||'',inside:!!selection&&!!host?.contains(selection.anchorNode)&&!!host.contains(selection.focusNode)};});assert.ok(source.inside&&source.text.length>10,JSON.stringify({source,points}));
  if(await page.getByRole('button',{name:'收起科研助手',exact:true}).isVisible())await page.waitForFunction(expected=>[...document.querySelectorAll('.research-selected blockquote,.research-candidate blockquote')].some(el=>el.textContent.replace(/\s+/g,' ').trim()===expected),source.text);return source.text;
}
async function stored(){return page.evaluate(async()=>{const {db,owner}=window.__researchLayout;const values=await db.localList(owner,'research:paper:');return values[0]?.value;});}
try{
  server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true,ignoreDefaultArgs:['--hide-scrollbars']});const context=await browser.newContext({viewport:{width:1366,height:900}});page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  await page.evaluate(async root=>{const base='/@fs/'+root,db=await import(base+'/lib/local-data/database.ts'),disk=await import(base+'/lib/local-data/disk-library.ts');const owner='research-layout-'+crypto.randomUUID();window.__researchLayout={owner,db};disk.useBrowserLibrary(owner);},root);
  await page.locator('nav[aria-label="阅读模式"] a[href="/research"]').click();await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles({name:'Research layout sample.pdf',mimeType:'application/pdf',buffer:syntheticPdf()});await settled(1);
  await check('Single bottom navigation order; page turns do not move the footer',async()=>{
    const footer=page.getByRole('navigation',{name:'科研阅读翻页',exact:true});assert.equal(await page.locator('.rpv-toolbar input[aria-label="论文页码"]').count(),0);
    const order=await footer.locator(':scope > button, :scope > form').evaluateAll(elements=>elements.map(e=>e.getAttribute('aria-label')||e.querySelector('input')?.getAttribute('aria-label')));assert.deepEqual(order,['论文上一页','论文页码','论文下一页']);assert.equal(await page.getByRole('button',{name:'批注与选文',exact:true}).count(),0);assert.equal(await page.getByRole('toolbar',{name:'科研选文操作'}).count(),0);
    const before=await snapshot();await footer.getByRole('button',{name:'论文下一页',exact:true}).click();await settled(2);const after=await snapshot();assert.ok(Math.abs(before.footer.top-after.footer.top)<1);await footer.getByRole('button',{name:'论文上一页',exact:true}).click();await settled(1);geometry.push({initial:before});
  });
  await check('Bare wheel zooms a single PDF about the mouse pointer in both directions',async()=>{
    for(let step=0;step<2;step++){
      await page.getByRole('button',{name:'放大论文',exact:true}).click();
      await settled(1);
    }
    const enlarged=await zoomPane('right',-120);
    assertZoomAnchor(enlarged);
    const reduced=await zoomPane('right',120);
    assertZoomAnchor(reduced);
    await page.getByRole('button',{name:'阅读页居中',exact:true}).click();
    await page.getByRole('button',{name:'论文适应宽度',exact:true}).click();
    await settled(1);
  });
  await check('Zoomed PDF pans to both ends with a real pointer and keeps bottom navigation fixed',async()=>{
    for(let i=0;i<6;i++){const state=await snapshot();if(state.paper.width>state.viewport.width+170)break;await page.getByRole('button',{name:'放大论文',exact:true}).click();await settled(1);}
    const before=await snapshot();assert.ok(before.paper.width>before.viewport.width+100);await pan(1800);const right=await snapshot();await pan(-3600);const left=await snapshot();geometry.push({zoomed:before,right,left});
    assert.ok(right.paper.left>=right.viewport.left+right.paddingLeft-3,JSON.stringify(right));assert.ok(left.paper.right<=left.viewport.right-left.paddingRight+3,JSON.stringify(left));assert.ok(Math.abs(right.footer.top-before.footer.top)<1&&Math.abs(left.footer.top-before.footer.top)<1);assert.ok(right.paper.left-left.paper.left>100);
    await page.getByRole('button',{name:'阅读页居中',exact:true}).click();assert.ok(Math.abs((await snapshot()).offset)<1);await page.getByRole('button',{name:'论文适应宽度',exact:true}).click();await settled(1);
  });
  await check('Real cross-page collecting preserves exact selections and saved highlighter rectangles',async()=>{
    // Opening the assistant first keeps the PDF width constant while selections are made.
    await page.locator('.rpv-assistant-tools').first().getByRole('button',{name:'AI 助读',exact:true}).click();await settled(1);
    await selectLine(1);await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'跨页选择',exact:true}).click();const first=await page.locator('.research-selected blockquote').textContent();
    await page.getByRole('button',{name:'论文下一页',exact:true}).click();await settled(2);await selectLine(2,0,44);await page.getByRole('button',{name:'加入选文',exact:true}).click();await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'结束接续',exact:true}).click();
    const full=await page.locator('.research-selected blockquote').textContent();assert.ok(full.startsWith(first));assert.ok(full.includes('Page 1')&&full.includes('Page 2'));assert.ok(full.includes('\n\n'));
    await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'划线',exact:true}).click();await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'黄色',exact:true}).click();await waitForStored(record=>record?.highlights?.length===1);
    const annotation=page.getByRole('dialog',{name:'划线批注'});
    assert.equal(await annotation.locator('blockquote').innerText(),full);
    await page.keyboard.press('Escape');await annotation.waitFor({state:'hidden'});
    const record=await stored(),highlight=record.highlights[0];assert.equal(highlight.quote,full);assert.deepEqual(highlight.segments.map(s=>s.page),[1,2]);assert.ok(highlight.segments.every(s=>s.rects.length&&s.rects.every(r=>r.x>=0&&r.y>=0&&r.x+r.width<=1.002&&r.y+r.height<=1.002)));
    await page.getByRole('button',{name:'收藏选文',exact:true}).click();await waitForStored(record=>record?.notes?.length===1);const notes=(await stored()).notes;assert.equal(notes[0].quote,full);assert.deepEqual(notes[0].pages,[1,2]);await page.screenshot({path:path.join(output,'cross-page-saved.png')});
  });
  await check('Panned original text still selects, and highlighter follows the same normalized coordinates',async()=>{
    await page.getByRole('button',{name:'论文上一页',exact:true}).click();await settled(1);await page.getByRole('button',{name:'缩小论文',exact:true}).click();await settled(1);await pan(-70);const state=await snapshot();assert.ok(state.offset<0);await selectLine(4,0,34);await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'划线',exact:true}).click();await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'黄色',exact:true}).click();await waitForStored(record=>record?.highlights?.length===2);
    const annotation=page.getByRole('dialog',{name:'划线批注'});
    await annotation.getByRole('textbox').fill('An observation on the selected line.');
    await annotation.getByRole('button',{name:'保存批注'}).click();
    await annotation.waitFor({state:'hidden'});
    await waitForStored(record=>record?.highlights?.length===2&&record.highlights.some(mark=>mark.note==='An observation on the selected line.'));
    const alignment=await page.evaluate(()=>{const paper=document.querySelector('.rpv-original-pane .rpv-page').getBoundingClientRect();return [...document.querySelectorAll('.rpv-saved-highlights i')].map(i=>{const r=i.getBoundingClientRect();return {x:(r.left-paper.left)/paper.width,y:(r.top-paper.top)/paper.height};});});const record=await stored();for(const h of record.highlights)for(const s of h.segments.filter(s=>s.page===1))for(const rect of s.rects)assert.ok(alignment.some(a=>Math.abs(a.x-rect.x)<.003&&Math.abs(a.y-rect.y)<.003));geometry.push({pannedSelection:state});
  });
  await check('Panned PDF search leaves paper and footer in place',async()=>{
    const original=page.locator('.rpv-original-viewport');
    const bounds=await original.boundingBox(), before=await snapshot();
    await page.getByRole('button',{name:'章节目录',exact:true}).click();await page.getByRole('tab',{name:'搜索',exact:true}).click();
    await page.getByRole('search',{name:'论文原文搜索'}).waitFor();
    assert.deepEqual(await original.boundingBox(),bounds);
    assert.equal((await snapshot()).footer.top,before.footer.top);
    await page.getByRole('button',{name:'关闭目录',exact:true}).click();
  });
  await check('Returning to the library and reopening preserves cross-page highlights and notes',async()=>{
    await page.getByRole('button',{name:'返回文献库',exact:true}).click();await page.locator('.research-shelf-open').filter({hasText:'Research layout sample'}).click();await settled(1);const record=await stored();assert.equal(record.highlights.length,2);assert.equal(record.notes.length,1);assert.deepEqual(record.notes[0].pages,[1,2]);await page.locator('.rpv-assistant-tools').first().getByRole('button',{name:'阅读笔记',exact:true}).click();const highlights=page.locator('.panel-record-list [data-record-id^="highlight:"]');await highlights.first().waitFor();assert.equal(await highlights.count(),2);
  });
  await check('At 1000px with left comparison and the assistant open, every bottom page action stays clickable',async()=>{
    await page.getByRole('button',{name:'论文适应宽度',exact:true}).click();await settled(1);await page.getByRole('button',{name:'翻译',exact:true}).click();const translation=page.getByRole('region',{name:'翻译控制',exact:true});await translation.getByRole('combobox',{name:'页面翻译显示方式',exact:true}).click();await page.getByRole('option',{name:'双文档对照',exact:true}).click();await translation.getByRole('button',{name:'收起翻译控制',exact:true}).click();await page.getByRole('region',{name:'中文译本文档',exact:true}).waitFor();await page.setViewportSize({width:1000,height:900});await settled(1);
    const previousSelection=page.getByRole('button',{name:'关闭选文操作',exact:true});
    if(await previousSelection.isVisible())await previousSelection.click();
    await selectLine(1,0,25);
    await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'跨页选择',exact:true}).click();
    await page.getByRole('button',{name:'AI 助读',exact:true}).click();
    const footer=page.getByRole('navigation',{name:'科研阅读翻页',exact:true}),assistant=page.getByRole('complementary',{name:'科研助手',exact:true});await assistant.waitFor();const f=await footer.boundingBox(),a=await assistant.boundingBox();assert.ok(a.y+a.height<=f.y+1,JSON.stringify({a,f}));geometry.push({narrowComparison:{assistant:a,footer:f}});
    await footer.getByRole('button',{name:'论文下一页',exact:true}).click();await settled(2);await footer.getByRole('button',{name:'论文上一页',exact:true}).click();await settled(1);await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'结束接续',exact:true}).click();await page.screenshot({path:path.join(output,'narrow-assistant-footer.png')});
  });
  await check('Complete Chinese and original document sheets render independently from the same PDF',async()=>{
    await page.getByRole('button',{name:'收起科研助手',exact:true}).click();await page.setViewportSize({width:1366,height:900});await settled(1);await settled(1,'left');
    const divider=page.getByRole('separator',{name:'调整双文档宽度',exact:true});await divider.focus();await divider.press('Enter');
    await page.getByRole('button',{name:'中文译本适应宽度',exact:true}).click();await page.getByRole('button',{name:'论文适应宽度',exact:true}).click();await settled(1,'left');await settled(1);
    const l=await paneState('left'),r=await paneState('right');assert.ok(Math.abs(l.paper.width-r.paper.width)<2,JSON.stringify({left:l,right:r}));assert.ok(Math.abs(l.paper.height-r.paper.height)<3);
    const pixels=await page.evaluate(()=>document.querySelector('.rpv-translated-page canvas').toDataURL()===document.querySelector('.rpv-original-pane .rpv-page canvas').toDataURL());assert.equal(pixels,true,'Equal-size documents on the same page must retain the original PDF pixels');
    await page.getByRole('button',{name:'中文译本下一页',exact:true}).click();await settled(2,'left');assert.equal((await paneState('right')).page,1);assert.equal(await page.getByRole('spinbutton',{name:'论文页码',exact:true}).inputValue(),'1');
    await page.getByRole('button',{name:'论文下一页',exact:true}).click();await settled(2);assert.equal((await paneState('left')).page,2);
    const leftInput=page.getByRole('spinbutton',{name:'中文译本页码',exact:true});await leftInput.fill('1');await leftInput.press('Enter');await settled(1,'left');assert.equal((await paneState('right')).page,2);
    await page.getByRole('button',{name:'论文上一页',exact:true}).click();await settled(1);assert.equal((await paneState('left')).page,1);geometry.push({initialPair:{left:l,right:r}});
  });
  await check('Bare wheel zooms only the pointed-at comparison document and anchors its PDF position',async()=>{
    for(const side of ['left','right']){
      const other=side==='left'?'right':'left';
      for(let step=0;step<3;step++){
        await page.getByRole('button',{name:side==='left'?'放大中文译本':'放大论文',exact:true}).click();
        await settled(1,side);
      }
      const untouched=await paneState(other);
      assertZoomAnchor(await zoomPane(side,-120));
      assert.deepEqual(await paneState(other),untouched);
      assertZoomAnchor(await zoomPane(side,120));
      assert.deepEqual(await paneState(other),untouched);
    }
  });
  await check('Alt+wheel on the PDF and plain wheel in the gutter scroll without changing zoom',async()=>{
    await page.getByRole('button',{name:'中文译本适应整页',exact:true}).click();await page.getByRole('button',{name:'论文适应整页',exact:true}).click();await settled(1,'left');await settled(1);const rightBefore=await paneState('right');
    for(let i=0;i<5;i++){await page.getByRole('button',{name:'放大中文译本',exact:true}).click();await settled(1,'left');if((await paneState('left')).scrollHeight>(await paneState('left')).viewport.height+300)break;}
    const leftZoom=await paneState('left');assert.ok(leftZoom.paper.height>rightBefore.paper.height+80);assert.equal((await paneState('right')).paper.width,rightBefore.paper.width);
    const point=pointOnPaper(leftZoom);
    await page.mouse.move(point.x,point.y);
    await page.keyboard.down('Alt');
    try{await page.mouse.wheel(0,160);}finally{await page.keyboard.up('Alt');}
    await pause(200);
    const leftScrolled=await paneState('left');assert.ok(leftScrolled.scrollTop>leftZoom.scrollTop+50);assert.equal(leftScrolled.paper.width,leftZoom.paper.width);assert.equal((await paneState('right')).scrollTop,rightBefore.scrollTop);
    for(let i=0;i<5;i++){await page.getByRole('button',{name:'放大论文',exact:true}).click();await settled(1);if((await paneState('right')).scrollHeight>(await paneState('right')).viewport.height+300)break;}
    const beforeRightWheel=await paneState('left'),rightZoom=await paneState('right');await wheelPane('right');const rightScrolled=await paneState('right');assert.ok(rightScrolled.scrollTop>rightZoom.scrollTop+50);assert.equal(rightScrolled.paper.width,rightZoom.paper.width);assert.equal((await paneState('left')).scrollTop,beforeRightWheel.scrollTop);assert.equal((await paneState('left')).paper.width,beforeRightWheel.paper.width);geometry.push({independentScroll:{left:leftScrolled,right:rightScrolled}});
  });
  await check('The divider responds to actual pointer dragging, keyboard resizing and bounded extremes',async()=>{
    const divider=page.getByRole('separator',{name:'调整双文档宽度',exact:true}),before=await paneState('left'),other=await paneState('right'),box=await divider.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height*.45);await page.mouse.down();await page.mouse.move(box.x+140,box.y+box.height*.45,{steps:18});await page.mouse.up();await pause(160);
    const dragged=await paneState('left'),shrunk=await paneState('right');assert.ok(dragged.pane.width>before.pane.width+100);assert.ok(shrunk.pane.width<other.pane.width-100);assert.ok(Math.abs(dragged.pane.width+shrunk.pane.width-before.pane.width-other.pane.width)<2);
    await divider.focus();await divider.press('ArrowLeft');await pause(80);const key=await paneState('left');assert.ok(Math.abs(dragged.pane.width-key.pane.width-24)<2);
    await divider.press('Shift+ArrowRight');await pause(80);assert.ok(Math.abs((await paneState('left')).pane.width-key.pane.width-64)<2);
    await divider.press('Home');await pause(80);const min=await paneState('left');assert.ok(min.pane.width>=230);await divider.press('End');await pause(80);const max=await paneState('left');assert.ok(max.pane.width>min.pane.width+100);assert.ok((await paneState('right')).pane.width>=230);
    await divider.press('Enter');await pause(100);assert.ok(Math.abs((await paneState('left')).pane.width-(await paneState('right')).pane.width)<2);geometry.push({divider:{before,dragged,min,max}});
  });
  await check('Each bottom horizontal scrollbar moves only its own document with a real pointer',async()=>{
    for(const side of ['left','right'])for(let i=0;i<8;i++){const state=await paneState(side);if(state.bar?.max>250)break;await page.getByRole('button',{name:side==='left'?'放大中文译本':'放大论文',exact:true}).click();await settled(1,side);}
    const leftBefore=await paneState('left'),rightBefore=await paneState('right');await dragScrollbar('left',90);const leftAfter=await paneState('left'),rightAfter=await paneState('right');assert.ok(Math.abs(leftAfter.paper.x-leftBefore.paper.x)>30,JSON.stringify({leftBefore,leftAfter}));assert.equal(rightAfter.paper.x,rightBefore.paper.x);assert.equal(rightAfter.scrollLeft,rightBefore.scrollLeft);assert.ok(Math.abs(leftAfter.paper.y-leftBefore.paper.y)<1);assert.ok(Math.abs(leftAfter.bar.y-leftBefore.bar.y)<1);assert.ok(Math.abs(leftAfter.bar.left-leftAfter.scrollLeft)<2);
    await dragScrollbar('right',90);const rightMoved=await paneState('right');assert.ok(Math.abs(rightMoved.paper.x-rightAfter.paper.x)>30);assert.equal((await paneState('left')).paper.x,leftAfter.paper.x);assert.ok(Math.abs(rightMoved.paper.y-rightAfter.paper.y)<1);assert.ok(Math.abs(rightMoved.bar.y-rightAfter.bar.y)<1);assert.ok(Math.abs(rightMoved.bar.left-rightMoved.scrollLeft)<2);geometry.push({horizontalBars:{leftBefore,leftAfter,rightBefore,rightMoved}});
  });
  await check('Collapsing and reopening restores the translated page, zoom and both scroll positions',async()=>{
    await page.getByRole('button',{name:'中文译本下一页',exact:true}).click();await settled(2,'left');await wheelPane('left',180);await dragScrollbar('left',40);const left=await paneState('left'),right=await paneState('right');
    await page.getByRole('button',{name:'收起译文对照',exact:true}).click();await page.getByRole('button',{name:'展开译文对照',exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'中文译本文档',exact:true}).isVisible(),false);assert.ok((await paneState('right')).pane.width>right.pane.width*1.7);assert.equal((await paneState('right')).page,1);
    await page.getByRole('button',{name:'展开译文对照',exact:true}).click();await settled(2,'left');await settled(1);const restored=await paneState('left');assert.equal(restored.page,left.page);assert.equal(restored.canvasWidth,left.canvasWidth);assert.ok(Math.abs(restored.scrollTop-left.scrollTop)<2);assert.ok(Math.abs(restored.scrollLeft-left.scrollLeft)<2,JSON.stringify({left,restored}));assert.equal((await paneState('right')).page,1);geometry.push({restoration:{left,restored}});await page.screenshot({path:path.join(output,'independent-documents.png')});
  });
  await check('Small-window independent footers remain reachable and original cross-page selection retains both pages',async()=>{
    await page.getByRole('button',{name:'中文译本适应宽度',exact:true}).click();await page.getByRole('button',{name:'论文适应宽度',exact:true}).click();await page.setViewportSize({width:1000,height:760});await settled(2,'left');await settled(1);await page.getByRole('separator',{name:'调整双文档宽度',exact:true}).focus();await page.getByRole('separator',{name:'调整双文档宽度',exact:true}).press('Enter');await settled(1);
    for(const label of ['中文译本阅读控制','英文原版阅读控制']){const box=await page.getByRole('toolbar',{name:label,exact:true}).boundingBox();assert.ok(box&&box.y>=0&&box.y+box.height<=760&&box.x>=0&&box.x+box.width<=1000,JSON.stringify({label,box}));}
    for(const label of ['中文译本横向滚动条','英文原版横向滚动条']){const box=await page.getByRole('scrollbar',{name:label,exact:true}).boundingBox();assert.ok(box&&box.y+box.height<=760,JSON.stringify({label,box}));}
    await page.locator('.rpv-assistant-tools').first().getByRole('button',{name:'AI 助读',exact:true}).click();const clear=page.getByRole('button',{name:'清除选文',exact:true});if(await clear.isVisible())await clear.click();await page.getByRole('button',{name:'收起科研助手',exact:true}).click();await wheelPane('right',-10000);await settled(1);const first=await selectLine(7,0,25);await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'跨页选择',exact:true}).click();assert.ok(first.includes('Page 1'),first);const leftBefore=await paneState('left');await page.getByRole('button',{name:'论文下一页',exact:true}).click();await settled(2);const second=await selectLine(7,0,28);assert.ok(second.includes('Page 2'),second);await page.getByRole('button',{name:'加入选文',exact:true}).click();await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'结束接续',exact:true}).click();await page.getByRole('button',{name:'AI 助读',exact:true}).click();const full=await page.locator('.research-selected blockquote').textContent();assert.equal(full,first+'\n\n'+second);assert.equal((await paneState('left')).page,leftBefore.page);assert.equal((await paneState('left')).scrollTop,leftBefore.scrollTop);await page.screenshot({path:path.join(output,'narrow-independent-footer.png')});
  });
  await check('Search keeps the independent Chinese document open',async()=>{
    await page.getByRole('button',{name:'收起科研助手',exact:true}).click();await page.setViewportSize({width:1366,height:900});await settled(2);await settled(2,'left');const leftBefore=await paneState('left');
    await page.getByRole('button',{name:'章节目录',exact:true}).click();await page.getByRole('tab',{name:'搜索',exact:true}).click();const input=page.getByRole('textbox',{name:'搜索论文关键词',exact:true});await input.fill('Page 1 line');await page.getByRole('search',{name:'论文原文搜索'}).getByRole('button').first().click();await settled(1);assert.equal(await page.getByRole('region',{name:'中文译本文档',exact:true}).isVisible(),true);assert.equal((await paneState('left')).page,leftBefore.page);assert.equal(await page.locator('.reader-directory').count(),0);
    assert.equal(await page.getByRole('button',{name:'框选图表',exact:true}).count(),0);
  });
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);report('PASS');
}catch(error){await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await server?.close();}
