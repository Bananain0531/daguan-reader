// Production Vite entry/App, all three modes' CSS, real pointer actions, isolated local books.
// This test never creates a DOM selection programmatically and blocks external requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..');
const reader=path.resolve(app,'..').replaceAll('\\','/');
const out=path.join(app,'test-results/fixed-reading-app');
fs.mkdirSync(out,{recursive:true});
const checks=[],errors=[],external=[];
let server,browser,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(read,description){for(let i=0;i<100;i++){if(await read())return;await pause(50);}throw Error('Timed out: '+description);}
function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,errors,external,error,scope:'Real native-app Vite entry + App and all mode styles; isolated IndexedDB; real mouse selection and clicks; external network blocked.'},null,2));}
async function check(name,run){await run();checks.push(name);console.log('PASS '+name);report('RUNNING');}
async function geometry(){return page.evaluate(()=>{
  const host=document.querySelector('.paged-reader-viewport'),paper=document.querySelector('.paged-reader-stack [data-reader-page]');
  const rect=e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height,right:b.right,bottom:b.bottom};};
  return {host:rect(host),paper:rect(paper),scrollTop:host.scrollTop,scrollHeight:host.scrollHeight,clientHeight:host.clientHeight,scrollWidth:host.scrollWidth,clientWidth:host.clientWidth,visible:[...document.querySelectorAll('.paged-reader-stack [data-reader-page]')].filter(e=>e.getBoundingClientRect().height&&getComputedStyle(e).display!=='none').length,text:paper.textContent,counter:document.querySelector('.paged-reader-counter')?.textContent,footer:rect(document.querySelector('.paged-reader-footer'))};
});}
async function choosePageMode(value) {
  await page.getByRole('button', {name: '阅读设置', exact: true}).click();
  await page.getByRole('radiogroup', {name: '翻页方式'}).getByRole('radio', {name: value === 'scroll' ? '上下滚动' : '固定分页'}).check();
  await page.getByRole('button', {name: '关闭阅读设置'}).click();
}
async function selectEndOfPage(){
  const points=await page.evaluate(()=>{
    const p=[...document.querySelectorAll('.paged-reader-stack p[data-paged-paragraph]')].filter(p=>p.textContent.length>45).at(-1);
    if(!p)throw Error('No selectable paragraph');
    function at(offset){const walk=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);let node,remaining=offset;while(node=walk.nextNode()){if(remaining<node.textContent.length){const r=document.createRange();r.setStart(node,remaining);r.setEnd(node,remaining+1);const box=[...r.getClientRects()].find(b=>b.width>0);return {x:box.left+Math.min(2,box.width/3),y:box.top+box.height/2};}remaining-=node.textContent.length;}throw Error('Offset not found');}
    return {a:at(p.textContent.length-40),b:at(p.textContent.length-6)};
  });
  await page.mouse.move(points.a.x,points.a.y);await page.mouse.down();await page.mouse.move(points.b.x,points.b.y,{steps:10});await page.mouse.up();
  assert.ok((await page.evaluate(()=>getSelection()?.toString().trim())).length>6);
}
async function clickEndOnCurrentPage(){
  const point=await page.evaluate(()=>{
    const p=[...document.querySelectorAll('.paged-reader-stack p[data-paged-paragraph]')].find(p=>p.textContent.length>50),walk=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);let node,n=35;while(node=walk.nextNode()){if(n<node.textContent.length){const r=document.createRange();r.setStart(node,n);r.setEnd(node,n+1);const b=[...r.getClientRects()].find(b=>b.width>0);return {x:b.left+b.width*.7,y:b.top+b.height/2};}n-=node.textContent.length;}throw Error('End point not found');
  });
  await page.mouse.click(point.x,point.y);
}

async function clickEdge(side) {
  const host = await page.locator('.paged-reader-viewport').boundingBox();
  await page.mouse.click(side === 'left' ? host.x + 6 : host.x + host.width - 6, host.y + host.height / 2);
}

async function readEnglishPosition() {
  return page.evaluate(async () => {
    const item = await __fixedApp.db.localGet(__fixedApp.owner, 'english:entry:fixed-english');
    return {chapter: item.chapter, paragraph: item.paragraph, offset: item.offset};
  });
}

async function visibleScrollTextPoints(scroll, chapter) {
  return scroll.evaluate((host, chapter) => {
    const bounds = host.getBoundingClientRect();
    for (const paragraph of host.querySelectorAll('p[data-chapter="' + chapter + '"]')) {
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      const points = [];
      let text;
      while (text = walker.nextNode()) {
        for (let index = 0; index < text.length; index++) {
          const range = document.createRange();
          range.setStart(text, index);
          range.setEnd(text, index + 1);
          const rect = range.getBoundingClientRect();
          if (!text.data[index].trim() || rect.width < 2 || rect.top < bounds.top + 115 || rect.bottom > bounds.bottom - 60) continue;
          points.push({x: rect.left + rect.width / 3, y: rect.top + rect.height / 2});
          if (points.length === 25) return [points[4], points.at(-1)];
        }
      }
    }
    throw Error('No visible paragraph to select');
  }, chapter);
}

try{
  server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});await server.listen();
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1366,height:900}});page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  await page.evaluate(async root=>{
    const base='/@fs/'+root;
    const db=await import(base+'/lib/local-data/database.ts'),disk=await import(base+'/lib/local-data/disk-library.ts'),en=await import(base+'/lib/local-data/library.ts'),zh=await import(base+'/lib/local-data/chinese.ts');
    const owner='fixed-reader-app-'+crypto.randomUUID();
    const english={id:'fixed-english',title:'Fixed English pages',author:'Synthetic QA',format:'TXT',chapters:[{id:'en-one',title:'A fixed reading page',paragraphs:['The reader follows a stable page and keeps the original text selected while moving across pages. '.repeat(140),'The end of this chapter.']},{id:'en-two',title:'The next chapter',paragraphs:['Another original paragraph keeps bookmarks and notes intact. '.repeat(90)]}]};
    const chinese={id:'fixed-chinese',title:'固定中文分页',author:'合成样本',format:'TXT',chapters:[{id:'zh-one',title:'固定画面的阅读',paragraphs:['文字保存在原来的段落里，屏幕只显示一页，翻页以后仍然可以选择前后相连的文字。'.repeat(150),'这一章的结尾。']},{id:'zh-two',title:'继续阅读',paragraphs:['新的章节也应该使用相同的固定画面与翻页方式。'.repeat(90)]}]};
    await en.saveLocalBook(owner,english,new Blob(['Synthetic English original'],{type:'text/plain'}));await zh.saveLocalChineseBook(owner,chinese,new Blob(['Synthetic Chinese original'],{type:'text/plain'}));
    window.__fixedApp={owner,db,english,chinese};disk.useBrowserLibrary(owner);
  },reader);
  await page.getByRole('button',{name:'阅读 Fixed English pages',exact:true}).click();
  await page.locator('.paged-reader-stack [data-reader-page]').waitFor();
  await check('production English entry renders a fixed single page; buttons replace text and wheel cannot scroll a long strip',async()=>{
    const before=await geometry();assert.equal(before.visible,1);assert.ok(before.scrollHeight<=before.clientHeight+1);assert.ok(before.scrollWidth<=before.clientWidth+1);
    await page.getByRole('button',{name:'下一页',exact:true}).click();const after=await geometry();assert.equal(after.visible,1);assert.notEqual(after.counter,before.counter);assert.equal(after.paper.y,before.paper.y);assert.equal(after.footer.y,before.footer.y);assert.equal(after.scrollTop,0);
    await page.mouse.move(after.host.x+80,after.host.y+100);await page.mouse.wheel(0,650);await pause(100);const wheel=await geometry();assert.equal(wheel.scrollTop,0);assert.equal(wheel.counter,after.counter);
  });
  await check('Windows page edges turn instantly at both wide and narrow widths, while a drag or word click keeps the page', async () => {
    for (const width of [1366, 820]) {
      await page.setViewportSize({width, height: 900});
      await pause(120);
      const before = await geometry();
      await clickEdge('right');
      await until(async () => (await geometry()).counter !== before.counter, 'right edge turns at width ' + width);
      const next = await geometry();
      assert.equal(next.scrollTop, 0);
      assert.equal(await page.locator('.paged-reader-viewport').evaluate(node => node.getAnimations({subtree: true}).length), 0);
      await clickEdge('left');
      await until(async () => (await geometry()).counter === before.counter, 'left edge returns at width ' + width);
      await page.mouse.move(before.host.right - 6, before.host.y + before.host.height * .35);
      await page.mouse.down();
      await page.mouse.move(before.host.right - 6, before.host.y + before.host.height * .65, {steps: 6});
      await page.mouse.up();
      assert.equal((await geometry()).counter, before.counter);
      await page.evaluate(() => getSelection()?.removeAllRanges());
    }
    await page.setViewportSize({width: 1366, height: 900});
    await pause(120);
    const before = await geometry();
    await page.locator('.paged-reader-stack [aria-label^="查词 "]').first().click();
    await page.getByLabel('阅读助手', {exact: true}).waitFor();
    assert.equal((await geometry()).counter, before.counter);
    await page.locator('.book-reader-toolbar').getByRole('button', {name: '收起阅读助手', exact: true}).click();
  });
  await check('real pointer selection survives two page buttons and becomes one English note',async()=>{
    await selectEndOfPage();await page.getByRole('button',{name:'跨页选择',exact:true}).click();
    const armed = (await geometry()).counter;
    await clickEdge('right');
    assert.equal((await geometry()).counter, armed);
    await page.getByRole('button',{name:'下一页',exact:true}).click();await page.getByRole('button',{name:'下一页',exact:true}).click();await clickEndOnCurrentPage();
    await page.getByRole('toolbar',{name:'英文选文操作'}).getByRole('button',{name:'批注',exact:true}).click();const quote=await page.locator('.en-note-dialog blockquote').textContent();assert.ok(quote.length>100);
    await page.getByLabel('英文阅读笔记').fill('Two-page pointer selection from the full App.');await page.getByRole('button',{name:'保存笔记',exact:true}).click();
    await until(()=>page.evaluate(async()=>{const s=await __fixedApp.db.localGet(__fixedApp.owner,'english:annotations:fixed-english');return s?.annotations.some(a=>a.note==='Two-page pointer selection from the full App.');}),'English note persisted');
    const saved=await page.evaluate(async()=>{const s=await __fixedApp.db.localGet(__fixedApp.owner,'english:annotations:fixed-english'),r=s.annotations.find(a=>a.kind==='note').range;return {text:r.text,original:__fixedApp.english.chapters[0].paragraphs[0].slice(r.start.offset,r.end.offset),start:r.start,end:r.end};});assert.equal(saved.text,quote);assert.equal(saved.text,saved.original);assert.ok(saved.end.offset>saved.start.offset+100);
  });
  await check('English notes stay at the right and leave page controls reachable at 1366, 1200 and 1000 pixels',async()=>{
    for(const width of [1366,1200,1000]){await page.setViewportSize({width,height:820});await page.getByRole('button',{name:'打开阅读记录',exact:true}).click();await page.getByLabel('英文笔记与书签',{exact:true}).waitFor();await page.locator('.en-notes-panel').evaluate(node=>Promise.all(node.getAnimations().map(animation=>animation.finished)));
      const g=await page.evaluate(()=>{const a=document.querySelector('.en-notes-panel').getBoundingClientRect(),b=document.querySelector('.reading-area').getBoundingClientRect(),f=document.querySelector('.paged-reader-footer').getBoundingClientRect();return {notes:{top:a.top,left:a.left,right:a.right,bottom:a.bottom,width:a.width},reading:{top:b.top},footer:{top:f.top,left:f.left,right:f.right}};});assert.ok(Math.abs(g.notes.top-g.reading.top)<2,JSON.stringify(g));assert.ok(g.notes.left>width*.4,JSON.stringify(g));assert.ok(g.notes.width>=260,JSON.stringify(g));assert.ok(g.notes.right<=width+1,JSON.stringify({width,...g}));assert.ok(g.notes.left>=g.footer.right-1||g.notes.bottom<=g.footer.top+1,JSON.stringify(g));
      await page.screenshot({path:path.join(out,'english-notes-'+width+'.png')});await page.getByRole('button',{name:'收起阅读记录',exact:true}).click();}
  });
  await page.setViewportSize({width:1366,height:900});await page.getByRole('button',{name:'返回书架',exact:true}).click();await page.locator('nav[aria-label="阅读模式"] a[href="/chinese"]').click();await page.getByRole('button',{name:'阅读 固定中文分页',exact:true}).click();await page.locator('.paged-reader-stack [data-reader-page]').waitFor();
  await check('Chinese uses the same fixed viewport and actual cross-page pointer selection can be annotated',async()=>{
    const before=await geometry();assert.equal(before.visible,1);assert.ok(before.scrollHeight<=before.clientHeight+1);await selectEndOfPage();await page.getByRole('button',{name:'跨页选择',exact:true}).click();await page.getByRole('button',{name:'下一页',exact:true}).click();await clickEndOnCurrentPage();await page.getByRole('button',{name:'批注',exact:true}).click();const quote=await page.locator('.zh-note-dialog blockquote').textContent();assert.ok(quote.length>30);await page.getByLabel('批注内容',{exact:true}).fill('真实鼠标跨页批注。');await page.getByRole('button',{name:'保存批注',exact:true}).click();await until(()=>page.evaluate(async()=>{const s=await __fixedApp.db.localGet(__fixedApp.owner,'chinese:state:fixed-chinese');return s.annotations.some(a=>a.note==='真实鼠标跨页批注。');}),'Chinese note persisted');const after=await geometry();assert.equal(after.visible,1);assert.equal(after.scrollTop,0);assert.equal(after.footer.y,before.footer.y);
  });
  await check('Chinese content assistance exposes the English-style module layout beside a fixed page',async()=>{
    await page.getByRole('button',{name:'打开AI助手',exact:true}).click();await page.getByRole('tab',{name:'内容梳理',exact:true}).click();
    for(const name of ['全书梳理','本章梳理','阅读提问','深度解读'])assert.ok(await page.getByRole('button',{name,exact:true}).count()||await page.getByRole('tab',{name,exact:true}).count(),name);
    await page.screenshot({path:path.join(out,'chinese-content.png')});const g=await geometry();assert.equal(g.visible,1);assert.ok(g.scrollHeight<=g.clientHeight+1);assert.equal(await page.getByLabel('阅读类型',{exact:true}).count(),0);
  });
  await check('Windows continuous mode works for both languages, crosses chapters by wheel and keeps the exact source point on switching', async () => {
    await page.getByRole('button', {name: '打开AI助手', exact: true}).click();
    await choosePageMode('scroll');
    const scroll = page.getByLabel('连续阅读区域', {exact: true});
    await scroll.waitFor();
    const initialTop = await scroll.evaluate(node => node.scrollTop);
    await scroll.hover();
    await page.mouse.wheel(0, 420);
    await until(async () => await scroll.evaluate(node => node.scrollTop) > initialTop, 'Chinese wheel movement');
    assert.equal(await page.locator('.paged-reader-footer').count(), 0);

    await page.getByRole('button',{name:'返回中文书架',exact:true}).click();
    await page.locator('nav[aria-label="阅读模式"] a[href="/"]').click();
    await page.getByRole('button', {name: /^(?:继续阅读|阅读) Fixed English pages$/}).click();
    await scroll.waitFor();
    await scroll.hover();
    for (let i = 0; i < 14; i++) {
      const entered = await scroll.evaluate(host => [...host.querySelectorAll('p[data-chapter="1"]')]
        .some(p => p.getBoundingClientRect().top < host.getBoundingClientRect().top + 45));
      if (entered) break;
      await page.mouse.wheel(0, 640);
      await pause(220);
    }
    await page.mouse.wheel(0, 160);
    await until(async () => {
      const {chapter, offset} = await readEnglishPosition();
      return chapter === 1 && offset > 0;
    }, 'English wheel entered the next chapter');
    const position = await readEnglishPosition();
    assert.ok(position.offset > 0, JSON.stringify(position));
    await choosePageMode('paged');
    const paragraph = page.locator(`.paged-reader-stack p[data-chapter="${position.chapter}"][data-paragraph="${position.paragraph}"]`);
    await paragraph.first().waitFor();
    assert.ok(await paragraph.evaluateAll((nodes, offset) => nodes.some(node =>
      Number(node.dataset.start) <= offset && Number(node.dataset.end) >= offset), position.offset));
  });
  await check('Mouse drag and scrolling extend a continuous selection into an exact source note', async () => {
    await choosePageMode('scroll');
    const scroll = page.getByLabel('连续阅读区域', {exact: true});
    await scroll.waitFor();
    await pause(300);
    const {chapter} = await readEnglishPosition();
    const [first, last] = await visibleScrollTextPoints(scroll, chapter);
    await page.mouse.move(first.x, first.y);
    await page.mouse.down();
    await page.mouse.move(last.x, last.y, {steps: 8});
    await pause(150);
    await page.mouse.up();
    const nativeSelection = await page.evaluate(() => getSelection()?.toString());
    assert.ok(nativeSelection.length >= 12, JSON.stringify({first, last, nativeSelection}));
    const selection = page.getByRole('toolbar', {name: '英文选文操作'});
    await selection.waitFor();
    await page.getByRole('button', {name: '跨页选择', exact: true}).click();
    const {top, room} = await scroll.evaluate(node => ({top: node.scrollTop, room: node.scrollHeight - node.clientHeight - node.scrollTop}));
    await scroll.hover();
    await page.mouse.wheel(0, room >= 250 ? 350 : -350);
    await until(async () => Math.abs(await scroll.evaluate(node => node.scrollTop) - top) > 80, 'scrolling with a stored selection start');
    await pause(160);
    const [, end] = await visibleScrollTextPoints(scroll, chapter);
    await page.mouse.click(end.x, end.y);
    await page.getByRole('button', {name: '确认选段', exact: true}).click();
    await selection.getByRole('button', {name: '批注', exact: true}).click();
    const quote = await page.locator('.en-note-dialog blockquote').textContent();
    assert.ok(quote.length > 100);
    await page.getByLabel('英文阅读笔记').fill('Continuous mouse selection from the full App.');
    await page.getByRole('button', {name: '保存笔记', exact: true}).click();
    await until(async () => await page.evaluate(async () => {
      const state = await __fixedApp.db.localGet(__fixedApp.owner, 'english:annotations:fixed-english');
      return state?.annotations.some(item => item.note === 'Continuous mouse selection from the full App.');
    }), 'continuous note persisted');
    const saved = await page.evaluate(async () => {
      const state = await __fixedApp.db.localGet(__fixedApp.owner, 'english:annotations:fixed-english');
      const range = state.annotations.find(item => item.note === 'Continuous mouse selection from the full App.').range;
      const original = __fixedApp.english.chapters[range.start.chapter].paragraphs[range.start.paragraph];
      return {text: range.text, original: original.slice(range.start.offset, range.end.offset)};
    });
    assert.equal(saved.text, quote);
    assert.equal(saved.text, saved.original);
  });
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);report('PASS');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await server?.close();}
