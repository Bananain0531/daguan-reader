import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchPreviewSample} from './preview/research-sample.mjs';

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const app = path.resolve(import.meta.dirname, '..');
const reader = path.resolve(app, '..').replaceAll('\\', '/');
const server = await createServer({root: app, configFile: path.join(app, 'vite.config.ts'), cacheDir:path.join(app,'node_modules',`.vite-note-jump-${process.pid}`), server: {host: '127.0.0.1', port: 0, hmr: false}});
const output=path.join(app,'test-results','research-note-jump');
await mkdir(output,{recursive:true});
const device=process.env.RESEARCH_NOTE_DEVICE;
assert.ok(!device||['phone','desktop'].includes(device),'RESEARCH_NOTE_DEVICE must be phone or desktop');
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({channel: 'msedge', executablePath: process.env.EDGE_EXECUTABLE});
  for (const mobile of [false, true].filter(value=>!device||device===(value?'phone':'desktop'))) {
    const page = await browser.newPage({viewport: {width: mobile ? 320 : 900, height: 840}, isMobile: mobile, hasTouch: mobile});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return /^https?:$/.test(url.protocol) && url.origin !== origin ? route.abort() : route.continue();
    });
    await page.goto(origin);
    await page.getByRole('heading', {name:'选择资料保存文件夹'}).waitFor();
    await page.evaluate(async ({reader, pdf}) => {
      const base = '/@fs/' + reader + '/lib/';
      const {importResearchPaper, updateResearchPaper, getResearchPaper} = await import(base + 'research-storage.ts');
      const {useBrowserLibrary} = await import(base + 'local-data/disk-library.ts');
      const owner = 'pdf-note-visit-' + crypto.randomUUID();
      const bytes = Uint8Array.from(atob(pdf), char => char.charCodeAt(0));
      const paper = await importResearchPaper(owner, new File([bytes], 'Note visit.pdf', {type: 'application/pdf'}));
      await updateResearchPaper(owner, paper.id, {pageCount: 3, page: 3, zoom: 1.5, relativeTop: 0, notes: [
        {id:'sample-note', page:1, color:'yellow', content:'Revisit this paragraph.', quote:'Independent document reading', createdAt:Date.now()},
      ], highlights:[{id:'sample-highlight',color:'yellow',quote:'A cross-page result',createdAt:Date.now()-100,
        segments:[1,2].map(page=>({page,text:'sample',rects:[{x:.1,y:.2,width:.2,height:.02}]}))}]});
      window.savedPaper = () => getResearchPaper(owner, paper.id);
      window.archivePaper = async () => {
        const {writeLocalArchive,restoreLocalArchive}=await import(base+'local-data/backup.ts');
        const {planArchiveMerge}=await import(base+'local-data/archive-merge.ts');
        const {localList}=await import(base+'local-data/database.ts');
        const chunks=[];
        await writeLocalArchive(owner,new WritableStream({write:chunk=>{chunks.push(chunk);}}));
        const target='notes-import-'+crypto.randomUUID();
        await restoreLocalArchive(target,[new File(chunks,'notes.zip')]);
        const before=await window.savedPaper(), restored=await getResearchPaper(target,paper.id);
        const current=new Map((await localList(owner,'')).map(row=>[row.key,row.value]));
        const incoming=new Map((await localList(target,'')).map(row=>[row.key,row.value]));
        const {readResearchFile}=await import(base+'research-storage.ts');
        incoming.set('research:file:'+paper.id,await readResearchFile(target,paper.id));
        const merge=await planArchiveMerge({get:async key=>current.get(key),keys:async prefix=>[...current.keys()].filter(key=>key.startsWith(prefix))},incoming);
        return {before:[before.notes,before.highlights],after:[restored.notes,restored.highlights],added:merge.result.annotations,page:restored.page};
      };
      useBrowserLibrary(owner);
    }, {reader, pdf: researchPreviewSample().pdf});

    const button = name => page.getByRole('button', {name, exact:true}).filter({visible:true});
    const viewport = page.locator('.rpv-continuous-viewport');
    const readingPosition = () => page.evaluate(() => ({
      sourceTop:document.querySelector('.rpv-continuous-viewport').scrollTop,
      reflowTop:document.querySelector('.research-reflow-scroll')?.scrollTop,
      mode:document.querySelector('[aria-label="科研阅读显示模式"] [aria-pressed="true"]')?.textContent,
    }));
    const rendered = target => page.waitForFunction(n => {
      const viewport=document.querySelector('.rpv-continuous-viewport'),bounds=viewport?.getBoundingClientRect();
      if(!bounds)return false;
      const pages=[...viewport.querySelectorAll('.page[data-page-number]')].map(host=>{
        const rect=host.getBoundingClientRect();
        return {host,visible:Math.max(0,Math.min(bounds.bottom,rect.bottom)-Math.max(bounds.top,rect.top))};
      }).sort((a,b)=>b.visible-a.visible);
      return pages[0]?.host.dataset.pageNumber===String(n)&&pages[0].host.querySelector('canvas')?.dataset.renderedPage===String(n);
    }, target);
    async function scrollToPage(target,relativeTop=0) {
      const movement=await viewport.evaluate((el,{target,relativeTop})=>{
        const host=el.querySelector(`.page[data-page-number="${target}"]`);
        const bounds=el.getBoundingClientRect(),rect=host.getBoundingClientRect();
        const top=Math.min(el.scrollHeight-el.clientHeight,Math.max(0,el.scrollTop+rect.top-bounds.top+relativeTop*host.clientHeight));
        return {delta:top-el.scrollTop,top,x:bounds.left+Math.min(100,bounds.width/2),y:bounds.top+bounds.height/2};
      },{target,relativeTop});
      await page.mouse.move(movement.x,movement.y);
      await page.mouse.wheel(0,movement.delta);
      await page.waitForFunction(top=>Math.abs(document.querySelector('.rpv-continuous-viewport').scrollTop-top)<6,movement.top);
      await rendered(target);
      if(target<=2)await page.locator(`.page[data-page-number="${target}"] [data-highlight-id="sample-highlight"]`).waitFor({state:'attached'});
    }
    const openPaper = page.locator('.research-shelf-open:visible').first();
    async function readerAction(desktopLabel,mobileLabel=desktopLabel) {
      if(mobile)await button('更多阅读操作').click();
      await button(mobile?mobileLabel:desktopLabel).click();
    }
    async function openNotes() {
      if(!await page.getByRole('complementary',{name:'科研笔记与书签'}).isVisible())await readerAction('阅读笔记','笔记与书签');
    }
    async function visit() {
      const note = page.locator('.panel-record-row').filter({hasText:'Revisit this paragraph.'});
      if (!await note.isVisible() && !await button('返回列表').isVisible()) {
        await openNotes();
      }
      if (await button('返回列表').isVisible()) await button('返回列表').click();
      const before = await readingPosition();
      const mark = page.locator('.panel-record-row').filter({hasText:'A cross-page result'});
      assert.ok(Math.abs((await mark.boundingBox()).height-(await note.boundingBox()).height)<0.5);
      await mark.click();
      await page.getByRole('heading',{name:'高亮',exact:true}).waitFor();
      await page.locator('.panel-record-detail .research-note-pages').getByRole('button',{name:'第 2 页'}).waitFor();
      if (mobile) assert.equal(await page.evaluate(()=>window.transightHandleAndroidBack()),true);
      else await button('返回列表').click();
      await note.click();
      await page.locator('.panel-record-detail').waitFor();
      assert.deepEqual(await readingPosition(),before);
      await button('查看原文').click();
      await rendered(1);
      await button('返回原页').waitFor();
    }

    await page.getByRole('link', {name:'科研阅读', exact:true}).filter({visible:true}).click();
    await openPaper.click();
    await rendered(3);
    const visitSearch = async viaEnter => {
      await button('章节目录').click();
      const directory = page.getByRole('complementary',{name:'目录与搜索'});
      await directory.getByRole('tab',{name:'搜索'}).click();
      const field = directory.getByRole('textbox',{name:'搜索论文关键词'});
      await field.fill('Independent document reading');
      const first = directory.locator('.zh-search-results button').first();
      await first.waitFor();
      if (viaEnter) await field.press('Enter'); else await first.click();
      await rendered(1);
      await button('返回原页').waitFor();
    };
    await visitSearch(false);
    await scrollToPage(2);
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(async () => (await window.savedPaper()).page), 3);
    await button('返回原页').click();
    await rendered(3);
    await visitSearch(true);
    await scrollToPage(2);
    await button('确认跳转此页').click();
    await page.waitForFunction(async () => (await window.savedPaper()).page === 2);
    await scrollToPage(3);
    console.log('PASS PDF search result selection, Enter, return, and confirmation — ' + (mobile ? 'phone' : 'desktop'));
    await scrollToPage(3,.08);
    const originalY = await viewport.evaluate(el => el.scrollTop);
    await page.waitForFunction(async()=> (await window.savedPaper()).page===3);
    await readerAction('添加书签');
    await page.waitForFunction(async()=> (await window.savedPaper()).notes.some(entry=>entry.kind==='bookmark'&&entry.page===3));
    await readerAction('移除书签');
    await page.waitForFunction(async()=> !(await window.savedPaper()).notes.some(entry=>entry.kind==='bookmark'&&entry.page===3));
    assert(await page.evaluate(async()=> (await window.savedPaper()).notes.some(entry=>entry.id==='sample-note')));
    await readerAction('添加书签');
    await page.waitForFunction(async()=> (await window.savedPaper()).notes.some(entry=>entry.kind==='bookmark'&&entry.page===3));
    const originalBookmark=await page.evaluate(async()=> (await window.savedPaper()).notes.find(entry=>entry.kind==='bookmark'));
    assert.ok(typeof originalBookmark.relativeTop==='number');
    const selectExcerpt=(offset=0)=>page.locator('.rpv-page[data-research-page="3"] .rpv-text-layer span').filter({hasText:'Synthetic data for visual review only.'}).first().evaluate((span,offset)=>{
      const range=document.createRange();range.selectNodeContents(span);
      if(offset)range.setStart(span.firstChild,offset);
      const selection=getSelection();
      selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));return selection.toString();
    },offset);
    const plainExcerpt=await selectExcerpt(3);
    const tools=page.getByRole('toolbar',{name:'科研选文操作'});
    await tools.getByRole('button',{name:'批注',exact:true}).click();
    const direct=page.getByRole('dialog',{name:'添加笔记',exact:true});
    await direct.getByRole('textbox',{name:'科研阅读笔记'}).fill('Standalone annotation.');
    await direct.getByRole('button',{name:'保存笔记'}).click();await direct.waitFor({state:'hidden'});
    const standalone=await page.evaluate(async()=> (await window.savedPaper()).notes.find(entry=>entry.content==='Standalone annotation.'));
    assert.equal(standalone.color,undefined);assert.equal(standalone.quote,plainExcerpt);assert.ok(standalone.segments[0].rects.length);
    assert.equal(await page.locator('.rpv-saved-highlights [data-highlight-id^="note:"]').count(),0);
    const chosen=await selectExcerpt();
    // A one-shot disk failure also exercises opening the editor after retrying the original write.
    if(!mobile)await page.evaluate(quote=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(record,...args){
        if(record.key?.startsWith('research:paper:')&&record.value.highlights?.some(mark=>mark.quote===quote&&mark.color==='blue')){
          IDBObjectStore.prototype.put=put;
          throw new Error('Synthetic highlight write failure');
        }
        return put.call(this,record,...args);
      };
    },chosen);
    await tools.getByRole('button',{name:'划线',exact:true}).click();
    await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'蓝色',exact:true}).click();
    if(!mobile){
      const retry=page.getByRole('alert').filter({hasText:'Synthetic highlight write failure'}).getByRole('button',{name:'重试保存'});
      await retry.waitFor();
      assert.equal(await page.evaluate(async quote=>(await window.savedPaper()).highlights.filter(mark=>mark.quote===quote).length,chosen),0);
      await retry.click();
    }
    await page.waitForFunction(async quote=>(await window.savedPaper()).highlights.some(mark=>mark.quote===quote&&mark.color==='blue'),chosen);
    const dialog=page.getByRole('dialog',{name:'划线批注',exact:true});
    await dialog.waitFor();
    assert.equal(await dialog.locator('blockquote').innerText(),chosen);
    assert.equal(await dialog.getByRole('textbox').inputValue(),'');
    const initial=await page.evaluate(async quote=>(await window.savedPaper()).highlights.find(mark=>mark.quote===quote),chosen);
    await dialog.getByRole('button',{name:'保存批注'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(async id=>(await window.savedPaper()).highlights.find(mark=>mark.id===id).note,initial.id),'');
    const blueMark=page.locator('.rpv-saved-highlights [data-color="blue"]').first();
    await blueMark.scrollIntoViewIfNeeded();
    const rect=await blueMark.boundingBox();
    const hit=[Math.round(rect.x+rect.width/2),Math.round(rect.y+rect.height/2)];
    await page.waitForFunction(([x,y])=>Boolean(document.elementFromPoint(x,y)?.closest('.rpv-page')),hit);
    if(mobile)await page.touchscreen.tap(...hit);else await page.mouse.click(...hit);
    await tools.getByRole('button',{name:'批注',exact:true}).click();
    assert.equal(await dialog.locator('blockquote').innerText(),chosen);
    await page.locator('.research-toast').waitFor({state:'hidden'});
    await page.screenshot({animations:'disabled',path:path.join(output,(mobile?'phone':'desktop')+'-annotation.png')});
    await dialog.getByRole('textbox',{name:'科研阅读笔记'}).fill('A blue research annotation.');
    await dialog.getByRole('button',{name:'保存批注'}).click();
    await dialog.waitFor({state:'hidden'});
    const written=await page.evaluate(async()=> (await window.savedPaper()).highlights.find(mark=>mark.note==='A blue research annotation.'));
    assert.equal(written.id,initial.id);assert.equal(written.quote,chosen);assert.equal(written.color,'blue');
    assert.equal(await page.evaluate(async quote=>(await window.savedPaper()).highlights.filter(mark=>mark.quote===quote).length,chosen),1);
    assert.equal(written.segments[0].page,3);assert.ok(written.segments[0].rects[0].width>0);
    assert.ok(await page.locator('.rpv-saved-highlights [data-color="blue"]').count()>0);
    const roundtrip=await page.evaluate(()=>window.archivePaper());
    assert.deepEqual(roundtrip.before,roundtrip.after);assert.equal(roundtrip.page,3);assert.equal(roundtrip.added,0);
    await openNotes();
    const notesPanel=page.getByRole('complementary',{name:'科研笔记与书签'});
    const markedRow=notesPanel.locator('.panel-record-row').filter({hasText:'A blue research annotation.'});
    await markedRow.waitFor();
    const legacy=notesPanel.locator('.panel-record-row').filter({hasText:'Revisit this paragraph.'});
    assert.equal(await legacy.locator('.panel-record-meta').getAttribute('data-color'),null);
    await markedRow.click();
    await notesPanel.getByRole('button',{name:'编辑批注'}).click();
    await dialog.getByRole('textbox',{name:'科研阅读笔记'}).fill('');
    await dialog.getByRole('button',{name:'保存批注'}).click();await dialog.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(async id=>(await window.savedPaper()).highlights.find(mark=>mark.id===id),written.id),{...written,note:''});
    await notesPanel.getByRole('button',{name:'返回列表'}).click();
    await page.waitForFunction(()=>{
      const bounds=document.querySelector('[aria-label="科研笔记与书签"]')?.getBoundingClientRect();
      return bounds&&bounds.x>=-.5&&bounds.right<=innerWidth+1&&bounds.height>200;
    });
    await page.locator('.research-toast').waitFor({state:'hidden'});
    await page.screenshot({animations:'disabled',path:path.join(output,(mobile?'phone':'desktop')+'-notes.png')});
    await notesPanel.getByRole('button',{name:'书签',exact:true}).click();
    await notesPanel.locator('.panel-record-row').click();
    await notesPanel.getByRole('heading',{name:'书签',exact:true}).waitFor();
    await notesPanel.getByRole('button',{name:'重命名书签'}).click();
    await page.getByRole('textbox',{name:'书签名称'}).fill('Return to findings');
    await button('保存名称').click();
    await notesPanel.locator('.panel-record-note').filter({hasText:'Return to findings'}).waitFor();
    await notesPanel.getByRole('button',{name:'划线与笔记'}).click();
    await button('收起阅读记录').click();
    await viewport.evaluate((el,y)=>{el.scrollTop=y;},originalY);
    await visit();
    await scrollToPage(2);
    assert.equal(await page.evaluate(async () => (await window.savedPaper()).page), 3);
    await button('返回原页').click();
    await rendered(3);
    await page.waitForFunction(y => Math.abs(document.querySelector('.rpv-original-viewport').scrollTop - y) < 5, originalY);
    assert.equal(await button('确认跳转此页').count(), 0);

    await visit();
    await scrollToPage(2);
    await button('确认跳转此页').click();
    await page.waitForFunction(async () => (await window.savedPaper()).page === 2);
    await visit();
    await button('返回文献库').click();
    await openPaper.click();
    await rendered(2);
    assert.equal(await button('返回原页').count(), 0);
    await openNotes();
    await notesPanel.getByRole('button',{name:'书签',exact:true}).click();
    await notesPanel.locator('.panel-record-row').filter({hasText:'Return to findings'}).click();
    await notesPanel.getByRole('button',{name:'查看原文'}).click();
    await rendered(3);
    assert.equal(await page.evaluate(async()=> (await window.savedPaper()).page),2);
    await page.waitForFunction(top=>{
      const host=document.querySelector('.rpv-page[data-research-page="3"]'),viewport=document.querySelector('.rpv-continuous-viewport');
      const offset=host.getBoundingClientRect().top-viewport.getBoundingClientRect().top+viewport.scrollTop;
      const expected=Math.min(viewport.scrollHeight-viewport.clientHeight,offset+top*host.offsetHeight);
      return Math.abs(viewport.scrollTop-expected)<6;
    },originalBookmark.relativeTop);
    await button('返回原页').click();await rendered(2);
    if(!mobile){await notesPanel.getByRole('button',{name:'划线与笔记'}).click();await button('收起阅读记录').click();}
    else {await openNotes();await notesPanel.getByRole('button',{name:'划线与笔记'}).click();await button('收起阅读记录').click();}
    console.log('PASS continuous PDF bookmarks, notes, highlights, and archive round-trip — '+(mobile?'phone':'desktop'));

    if (mobile) {
      const display=async name=>page.getByRole('group',{name:'科研阅读显示模式'}).getByRole('button',{name,exact:true}).click();
      const translated=page.locator('.research-reflow-scroll');
      const scrollTranslated=async target=>{
        const sheet=translated.locator(`.research-reflow-sheet[data-reflow-page="${target}"]`);
        for(let pass=0;pass<2;pass++){
          const movement=await translated.evaluate((host,target)=>{
            const sheet=host.querySelector(`.research-reflow-sheet[data-reflow-page="${target}"]`),bounds=host.getBoundingClientRect(),rect=sheet.getBoundingClientRect();
            const top=Math.min(host.scrollHeight-host.clientHeight,Math.max(0,host.scrollTop+rect.top-bounds.top+40));
            return {delta:top-host.scrollTop,x:bounds.left+bounds.width/2,y:bounds.top+bounds.height/2};
          },target);
          await page.mouse.move(movement.x,movement.y);await page.mouse.wheel(0,movement.delta);
          await sheet.locator('.research-reflow-block').first().waitFor();
          await page.waitForTimeout(160);
        }
        await page.waitForFunction(target=>{
          const host=document.querySelector('.research-reflow-scroll'),bounds=host.getBoundingClientRect();
          const current=[...host.querySelectorAll('[data-reflow-page]')].find(sheet=>sheet.getBoundingClientRect().bottom>bounds.top+host.clientHeight/2);
          return Number(current?.dataset.reflowPage)===target;
        },target);
      };
      await display('译文');
      await scrollTranslated(3);
      await page.waitForFunction(async()=>(await window.savedPaper()).page===3);
      const translatedTop=await translated.evaluate(host=>host.scrollTop);
      await visit();
      await display('译文');
      await scrollTranslated(1);
      assert.equal(await page.evaluate(async()=>(await window.savedPaper()).page),3);
      await button('返回原页').click();
      await translated.waitFor({state:'visible'});
      await page.waitForFunction(top=>Math.abs(document.querySelector('.research-reflow-scroll').scrollTop-top)<8,translatedTop);
      await scrollTranslated(2);
      await page.waitForFunction(async()=>(await window.savedPaper()).page===2);
      await visit();
      await display('译文');
      await scrollTranslated(3);
      assert.equal(await page.evaluate(async()=>(await window.savedPaper()).page),2);
      await button('确认跳转此页').click();
      await page.waitForFunction(async () => (await window.savedPaper()).page === 3);
      await display('原文');
      await rendered(3);
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS PDF note recall, confirm and abandoned jump — ' + (mobile ? 'phone and continuous translation' : 'desktop'));
  }
} catch(error) {
  const page=browser?.contexts().at(-1)?.pages().at(-1);
  if(page)await page.screenshot({animations:'disabled',path:path.join(output,'failure.png')}).catch(()=>{});
  throw error;
} finally {
  await browser?.close();
  await server.close();
}

