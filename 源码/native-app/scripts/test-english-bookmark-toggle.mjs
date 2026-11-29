// Exercise the production reader and durable annotation store with an isolated English book.
import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app = path.resolve(import.meta.dirname, '..');
const root = path.resolve(app, '..').replaceAll('\\', '/');
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const server = await createServer({root: app, configFile: path.join(app, 'vite.config.ts'), server: {host: '127.0.0.1', port: 0, hmr: false}});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({channel: 'msedge', executablePath: process.env.EDGE_EXECUTABLE});
  for (const mobile of [false, true]) for (const mode of ['paged', 'scroll']) {
    const context = await browser.newContext({viewport: mobile ? {width: 390, height: 844} : {width: 1260, height: 820}, hasTouch: mobile, isMobile: mobile, reducedMotion: 'reduce'});
    const errors = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (/^https?:$/.test(url.protocol) && url.origin !== origin) {
        errors.push(url.href);
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', {name, exact: true}).filter({visible: true});
    const press = locator => mobile ? locator.tap() : locator.click();
    const toggle = async name => {
      if (mobile) await press(button('更多阅读操作'));
      const target = button(name);
      await target.waitFor();
      if (!mobile) assert.equal(await target.getAttribute('aria-pressed'), String(name === '取消书签'));
      await press(target);
    };
    try {
      await page.goto(origin);
      await page.getByRole('heading', {name: '选择资料保存文件夹'}).waitFor();
      await page.evaluate(async ({root, mobile, mode}) => {
        const lib = '/@fs/' + root + '/lib/';
        const {useBrowserLibrary} = await import(lib+'local-data/disk-library.ts');
        const {saveLocalBook} = await import(lib+'local-data/library.ts');
        const {loadEnglishAnnotations, mutateEnglishAnnotations} = await import(lib+'local-data/english-annotations.ts');
        const owner = 'bookmark-toggle-' + crypto.randomUUID();
        const sentence = 'Along the river, the reader opened the well-worn book. ';
        const book = {id:'bookmark-qa', title:'Along the River', author:'QA', format:'TXT',
          chapters:[{id:'river',title:'The river',paragraphs:[sentence.repeat(160)]},
            {id:'harbour',title:'The harbour',paragraphs:['The ships returned.']}]};
        await saveLocalBook(owner,book,new Blob([sentence]));
        const initial = await loadEnglishAnnotations(owner,book);
        const base = {contentRevision:initial.contentRevision,note:'',createdAt:1,updatedAt:1};
        const start = {chapter:0,paragraph:0,offset:0};
        await mutateEnglishAnnotations(owner,book,base.contentRevision,()=>[
          {...base,kind:'bookmark',id:'legacy-inside-page',color:'yellow',position:{...start,offset:32}},
          {...base,kind:'bookmark',id:'other-chapter',position:{...start,chapter:1},note:'Keep this name'},
          {...base,kind:'note',id:'unrelated-note',note:'Keep this annotation',range:{start,end:{...start,offset:5},text:'Along'}},
        ]);
        window.readTestRecords = async () => (await loadEnglishAnnotations(owner,book)).annotations;
        localStorage.setItem('transight.'+(mobile?'mobile':'desktop')+'.book-reading-mode',mode);
        useBrowserLibrary(owner);
      },{root,mobile,mode});

      const surface = page.locator(mode==='paged'?'.paged-reader-stack [data-reader-page]':'.mobile-scroll-reader-viewport');
      await press(button('阅读 Along the River'));
      await surface.waitFor();
      const before = await page.evaluate(()=>window.readTestRecords());
      const protectedRecords = before.filter(item=>item.id!=='legacy-inside-page');
      await toggle('取消书签');
      await page.waitForFunction(async()=>!(await window.readTestRecords()).some(item=>item.id==='legacy-inside-page'));
      assert.deepEqual(await page.evaluate(()=>window.readTestRecords()),protectedRecords);

      await toggle('添加书签');
      await page.waitForFunction(async()=>(await window.readTestRecords()).length===3);
      const first = await page.evaluate(async()=>(await window.readTestRecords()).find(item=>item.kind==='bookmark'&&item.position.chapter===0));
      if (mode==='paged') {
        await press(button('下一页'));
        await page.locator('.paged-reader-stack [data-reader-page="1"]').waitFor();
      } else {
        await surface.evaluate(el=>el.scrollBy({top:el.clientHeight*1.6,behavior:'instant'}));
        await page.waitForFunction(()=>document.querySelector('.mobile-scroll-reader-viewport').scrollTop>500);
      }
      await toggle('添加书签');
      await page.waitForFunction(async()=>(await window.readTestRecords()).length===4);
      await toggle('取消书签');
      await page.waitForFunction(async()=>(await window.readTestRecords()).length===3);
      const kept = await page.evaluate(()=>window.readTestRecords());
      assert.deepEqual(kept.find(item=>item.id===first.id),first);
      assert.deepEqual(kept.filter(item=>item.id!==first.id),protectedRecords);

      await press(button('返回书架'));
      await press(button('继续阅读 Along the River'));
      await surface.waitFor();
      await toggle('添加书签');
      await page.waitForFunction(async()=>(await window.readTestRecords()).length===4);
      await toggle('取消书签');
      await page.waitForFunction(async()=>(await window.readTestRecords()).length===3);
      assert.deepEqual(await page.evaluate(()=>window.readTestRecords()),kept);
      assert.deepEqual(errors,[]);
      console.log('PASS '+(mobile?'phone':'desktop')+' '+mode+' — remove an interior bookmark, add/remove the next page, reopen and preserve other records');
    } finally {await context.close();}
  }
} finally {
  await browser?.close();
  await server.close();
}
