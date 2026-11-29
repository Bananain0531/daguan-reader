import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app = path.resolve(import.meta.dirname, '..');
const reader = path.resolve(app, '..').replaceAll('\\', '/');
const out = path.join(app, 'test-results/mobile-book-reading');
fs.mkdirSync(out, {recursive: true});
const checks = [], errors = [], external = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser, page, cdp;

async function test(label, run) {
  await run();
  checks.push(label);
  console.log('PASS ' + label);
}

function report(error) {
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({
    status: error ? 'FAIL' : 'PASS',
    scope: 'Production Vite entry and isolated data, Chromium CDP touchStart/move/end. No selection injection or external AI requests.',
    checks, errors, external, error: error?.stack,
  }, null, 2));
}

async function character(relativeOffset = 20) {
  return page.evaluate(relativeOffset => {
    const paragraph = document.querySelector('.paged-reader-stack p[data-paged-paragraph]');
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    let offset = relativeOffset, text;
    while (text = walker.nextNode()) {
      if (offset < text.length) {
        const range = document.createRange();
        range.setStart(text, offset);
        range.setEnd(text, offset + 1);
        const {left, top, width, height} = range.getBoundingClientRect();
        if (width && height) return {x: left + width * .4, y: top + height * .55};
      }
      offset -= text.length;
    }
    throw new Error('No character at requested offset');
  }, relativeOffset);
}

async function hold(at) {
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [at]});
  await wait(600);
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
}

function visiblePaper() {return page.locator('.paged-reader-stack [data-reader-page]');}
async function swipePage(direction=1, vertical=false, expectMotion=false) {
  const area=await visiblePaper().boundingBox();
  const start={x:area.x+area.width*(direction>0?.78:.22),y:area.y+area.height*.6};
  const end=vertical?{x:start.x,y:start.y-130}:{x:area.x+area.width*(direction>0?.22:.78),y:start.y};
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});
  for(let index=1;index<=7;index++){
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+(end.x-start.x)*index/7,y:start.y+(end.y-start.y)*index/7}]});
    await wait(12);
  }
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  if(expectMotion){
    await page.waitForFunction(()=>document.querySelector('.paged-reader-viewport')?.hasAttribute('data-page-sliding'));
    const motion=await visiblePaper().evaluate(el=>el.getAnimations()[0]?.effect.getKeyframes()[0]?.translate);
    assert.ok(direction>0?parseFloat(motion)>0:parseFloat(motion)<0);
  }
  await wait(260);
  await page.locator('.paged-reader-slide-overlay section').waitFor({state:'detached'});
}
function nextPage() {return swipePage();}
function crossPage() {return page.getByRole('toolbar', {name: /选文操作/}).getByRole('button', {name: '跨页选择', exact: true}).tap();}
function more() {return page.getByRole('button', {name: '更多阅读操作', exact: true}).tap();}
async function assertToolbarClearOfSelection(toolbar, side) {
  await toolbar.waitFor();
  if(side) assert.equal(await toolbar.getAttribute('data-selection-placement'), side);
  const geometry = await toolbar.evaluate(menu => {
    const bounds = menu.getBoundingClientRect();
    const marks = [...document.querySelectorAll('.paged-reader-selection-layer > span')].map(el => el.getBoundingClientRect());
    return {
      selected: marks.length,
      fits: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
      overlaps: marks.some(mark => bounds.left < mark.right && bounds.right > mark.left &&
        bounds.top < mark.bottom && bounds.bottom > mark.top),
    };
  });
  assert.ok(geometry.selected > 0 && geometry.fits && !geometry.overlaps, JSON.stringify(geometry));
}
async function assertSingleActionRow(toolbar) {
  const layout = await toolbar.locator('.reader-selection-scroll').evaluate(strip => {
    const controls = [...strip.querySelectorAll('button')].map(button => button.getBoundingClientRect());
    const bounds = strip.getBoundingClientRect();
    return {
      fits: bounds.left >= 0 && bounds.right <= innerWidth && strip.scrollWidth > strip.clientWidth,
      oneRow: controls.every(box => Math.abs(box.y - controls[0].y) < 1 && box.width >= 44 && box.height >= 44),
      height: bounds.height,
    };
  });
  assert.ok(layout.fits && layout.oneRow && layout.height < 64, JSON.stringify(layout));
}
async function firstFragment() {
  return page.locator('.paged-reader-stack p[data-paged-paragraph]').first().getAttribute('data-start');
}

async function inspectGeometry() {
  return page.evaluate(() => {
    const paper = document.querySelector('.paged-reader-paper').getBoundingClientRect();
    const footer = document.querySelector('.paged-reader-footer').getBoundingClientRect();
    const host = document.querySelector('.paged-reader-viewport');
    return {paper: paper.toJSON(), footer: footer.toJSON(), width: innerWidth, height: innerHeight, scroll: host.scrollTop};
  });
}

try {
  server = await createServer({root: app, configFile: path.join(app, 'vite.config.ts'), server: {host: '127.0.0.1', port: 0, hmr: false}});
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const context = await browser.newContext({viewport: {width: 390, height: 824}, isMobile: true, hasTouch: true, deviceScaleFactor: 2});
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (/^https?:/.test(url.protocol) && url.origin !== origin) {
      external.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  cdp = await context.newCDPSession(page);
  await page.goto(origin);
  await page.getByRole('heading', {name: '选择资料保存文件夹', exact: true}).waitFor();
  await page.evaluate(async root => {
    document.documentElement.setAttribute('data-mobile-layout', '');
    window.dispatchEvent(new Event('transight:mobile-layout-change'));
    const base = '/@fs/' + root;
    const db = await import(base + '/lib/local-data/database.ts');
    const disk = await import(base + '/lib/local-data/disk-library.ts');
    const en = await import(base + '/lib/local-data/library.ts');
    const zh = await import(base + '/lib/local-data/chinese.ts');
    const owner = 'mobile-book-test-' + crypto.randomUUID();
    const english = {id: 'mobile-english', title: 'English Touch Reader', author: 'QA', format: 'TXT', chapters: [
      {id: 'en', title: 'The Page', paragraphs: ['The reader follows a stable page and keeps the original text selected while moving across pages. '.repeat(180), 'The final lighthouse marker is here.']},
    ]};
    const chinese = {id: 'mobile-chinese', title: '手机阅读样本', author: '合成资料', format: 'TXT', chapters: [
      {id: 'zh', title: '触屏跨页选段', paragraphs: ['触摸选中文字，并在翻页后选择结束位置。原文、批注和书签都应保持一致。'.repeat(190)]},
      {id: 'zh-next', title: '接续一章', paragraphs: ['下一章节也能够继续保留选文。完整的文字按照原来的内容顺序保存。'.repeat(8)]},
    ]};
    await en.saveLocalBook(owner, english, new Blob(['Synthetic original']));
    await zh.saveLocalChineseBook(owner, chinese, new Blob(['合成原文件']));
    window.mobileFixture = {db, owner, english, chinese};
    disk.useBrowserLibrary(owner);
  }, reader);

  await page.getByRole('button', {name: /^(?:继续阅读|阅读) English Touch Reader$/}).tap();
  await visiblePaper().waitFor();

  await test('Phone reader keeps one paper and full-size footer at 360, 390, 430 and landscape widths', async () => {
    for (const [width, height] of [[360, 760], [390, 824], [430, 890], [824, 390], [390, 824]]) {
      await page.setViewportSize({width, height});
      await wait(200);
      const before = await inspectGeometry();
      assert.equal(await visiblePaper().count(), 1);
      assert.ok(before.footer.bottom <= before.height + 1, JSON.stringify(before));
      assert.ok(before.footer.left >= 0 && before.footer.right <= before.width + 1, JSON.stringify(before));
      assert.ok(before.paper.width > 200 && before.paper.height > 200, JSON.stringify(before));
      assert.ok((await page.getByRole('button', {name: '下一页', exact: true}).boundingBox()).height >= 48);
      assert.equal(before.scroll, 0);
    }
    await page.screenshot({path: path.join(out, 'en-phone.png')});
  });

  await test('Horizontal swipes slide pages, vertical swipes stay still and no fixed cross-page control occupies the reading chrome', async () => {
    assert.equal(await page.locator('.mobile-scroll-reader').count(),0);
    assert.equal(await page.getByRole('button',{name:'跨页选择',exact:true}).count(),0);
    assert.equal(await page.locator('.paged-reader-footer [aria-label="跨页选择"]').count(),0);
    const initial=await firstFragment();
    await swipePage(1,false,true);
    assert.notEqual(await firstFragment(),initial);
    const next=await firstFragment();
    await swipePage(1,true);
    assert.equal(await firstFragment(),next);
    assert.equal(await page.locator('.paged-reader-viewport').evaluate(el=>el.scrollTop),0);
    await swipePage(-1,false,true);
    assert.equal(await firstFragment(),initial);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>{
      const surface=document.querySelector('.paged-reader-viewport');
      window.motionWithReducedPreference=false;
      const observer=new MutationObserver(()=>{if(surface.hasAttribute('data-page-sliding'))window.motionWithReducedPreference=true;});
      observer.observe(surface,{attributes:true,attributeFilter:['data-page-sliding']});
    });
    await swipePage();
    assert.notEqual(await firstFragment(),initial);
    assert.equal(await page.evaluate(()=>window.motionWithReducedPreference),false);
    await swipePage(-1);
    assert.equal(await firstFragment(),initial);
    await page.emulateMedia({reducedMotion:'no-preference'});
    assert.equal(await page.locator('.paged-reader').getAttribute('data-selection-phase'),'idle');
  });

  await test('Phone selection actions move below top text and above bottom text without covering the range', async () => {
    await nextPage();
    await page.locator('[data-page-sliding]').waitFor({state:'detached'});
    const toolbar = page.getByRole('toolbar', {name:'英文选文操作'});
    const paragraph = visiblePaper().locator('p[data-paged-paragraph]').first();
    const bottomWord = await paragraph.evaluate(el=>[...el.textContent.matchAll(/\b[A-Za-z]{4,}\b/g)].at(-1).index+2);
    await hold(await character(8));
    await assertToolbarClearOfSelection(toolbar, 'below');
    await toolbar.getByRole('button', {name:'关闭选文操作'}).tap();
    await toolbar.waitFor({state:'hidden'});
    await hold(await character(bottomWord));
    await assertToolbarClearOfSelection(toolbar, 'above');
    await toolbar.getByRole('button', {name:'关闭选文操作'}).tap();
    await swipePage(-1);
    await page.locator('[data-page-sliding]').waitFor({state:'detached'});
  });
  await test('English selection actions share one scrollable row at 320 and 360 pixels', async () => {
    const toolbar = page.getByRole('toolbar', {name: '英文选文操作'});
    for (const width of [320, 360]) {
      await page.setViewportSize({width, height: 760});
      await wait(200);
      await hold(await character(25));
      await assertToolbarClearOfSelection(toolbar);
      await assertSingleActionRow(toolbar);
      if(width===320)await page.screenshot({path:path.join(out,'english-selection-320.png')});
      await toolbar.getByRole('button', {name: '关闭选文操作'}).tap();
      await toolbar.waitFor({state: 'hidden'});
    }
    await page.setViewportSize({width: 390, height: 824});
    await wait(200);
  });
  await test('English long-press, page turn, endpoint touch and confirm save exact original text as a note', async () => {
    await hold(await character(25));
    const toolbar = page.getByRole('toolbar', {name: '英文选文操作'});
    await toolbar.waitFor();
    await crossPage();
    assert.match(await page.locator('.paged-reader-touch-hint').textContent(), /翻页后/);
    const first = await firstFragment();
    await nextPage();
    assert.notEqual(await firstFragment(), first);
    const end = await character(38);
    await page.touchscreen.tap(end.x, end.y);
    await page.getByRole('button', {name: '确认选段', exact: true}).tap();
    await assertToolbarClearOfSelection(toolbar);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
        writeText: async text => {window.copiedBookText = text;},
      }});
    });
    await toolbar.getByRole('button', {name: '复制原文', exact: true}).tap();
    await page.waitForFunction(() => !!window.copiedBookText);
    const copied = await page.evaluate(() => window.copiedBookText);
    const assistant = page.getByLabel('阅读助手', {exact: true});
    async function openSelectedTranslation() {
      await toolbar.getByRole('button', {name: '翻译 / 解析', exact: true}).tap();
      await assistant.waitFor();
      assert.equal(await assistant.locator('.assistant-tabs .active').textContent(), '短语与句子');
      assert.equal(await assistant.locator('.analysis-section .selected-quote').first().textContent(), copied);
      assert.equal(await toolbar.isVisible(), false);
      assert.equal(await page.evaluate(() => getSelection().isCollapsed), true);
    }
    await openSelectedTranslation();
    await assistant.getByRole('button', {name: '单词', exact: true}).tap();
    await assistant.getByLabel('查询单词', {exact: true}).fill('weather');
    await assistant.getByRole('button', {name: '查询', exact: true}).tap();
    await assistant.getByRole('heading', {name: 'weather', exact: true}).waitFor();
    await assistant.getByRole('button', {name: '收起阅读助手', exact: true}).tap();
    await toolbar.waitFor();

    await openSelectedTranslation();
    const shade = await page.getByRole('button', {name: '关闭阅读面板', exact: true}).boundingBox();
    const panel = await assistant.boundingBox();
    await page.touchscreen.tap(shade.x + shade.width / 2, (shade.y + panel.y) / 2);
    await toolbar.waitFor();

    await openSelectedTranslation();
    assert.equal(await page.evaluate(() => window.transightHandleAndroidBack()), true);
    await toolbar.waitFor();
    await toolbar.getByRole('button', {name: '批注', exact: true}).tap();
    assert.equal(await page.locator('.en-note-dialog blockquote').textContent(), copied);
    await page.getByLabel('英文阅读笔记').fill('Touch range across pages');
    await page.getByRole('button', {name: '保存笔记', exact: true}).tap();
    await page.waitForFunction(async () => {
      const {db, owner} = mobileFixture;
      const data = await db.localGet(owner, 'english:annotations:mobile-english');
      return data?.annotations.some(note => note.note === 'Touch range across pages');
    });
    const result = await page.evaluate(async () => {
      const {db, owner, english} = mobileFixture;
      const {annotations} = await db.localGet(owner, 'english:annotations:mobile-english');
      const saved = annotations.find(item => item.note === 'Touch range across pages');
      return {saved, original: english.chapters[0].paragraphs[0].slice(saved.range.start.offset, saved.range.end.offset)};
    });
    assert.equal(result.saved.range.text, result.original);
    assert.equal(copied, result.original);
    assert.ok(result.original.length > 80);
  });

  async function locateSavedEnglishNote() {
    await page.evaluate(async () => {
      const {db, owner} = mobileFixture;
      const {annotations} = await db.localGet(owner, 'english:annotations:mobile-english');
      const record = annotations.find(note => note.note === 'Touch range across pages');
      history.pushState({}, '', '/?book=mobile-english&record=' + encodeURIComponent(record.id));
      window.dispatchEvent(new Event('transight:native-route'));
    });
    await page.waitForFunction(() => document.querySelector('.paged-reader-stack [data-reader-page]')?.getAttribute('data-reader-page') === '0');
  }

  await test('English notes expand to full screen, close to the same page and open at their source link', async () => {
    const before = await firstFragment();
    await page.getByRole('button', {name: '打开 AI 助读', exact: true}).tap();
    await page.getByRole('button', {name: '笔记与书签', exact: true}).tap();
    const notes = page.getByLabel('英文笔记与书签', {exact: true});
    assert.ok((await notes.boundingBox()).y > 52);
    await notes.getByRole('button', {name: '展开至全屏', exact: true}).tap();
    assert.ok((await notes.boundingBox()).y < 10);
    await page.screenshot({path: path.join(out, 'en-fullscreen-notes.png')});
    await notes.getByRole('button', {name: '收起阅读记录', exact: true}).tap();
    assert.equal(await firstFragment(), before);
    for (let visit = 0; visit < 2; visit++) {
      await locateSavedEnglishNote();
      await page.getByRole('button', {name: '返回阅读记录', exact: true}).tap();
      await page.locator('[data-record-view=books]').waitFor();
      await page.getByRole('button', {name: '书库', exact: true}).tap();
      await page.getByRole('button', {name: '继续阅读 English Touch Reader', exact: true}).waitFor();
    }
  });

  await test('Page jump and original-text search work; rotation and immersive mode preserve the located passage', async () => {
    await page.getByRole('button', {name: /^(?:继续阅读|阅读) English Touch Reader$/}).tap();
    await visiblePaper().waitFor();
    await page.getByRole('button', {name: '跳转本章页码', exact: true}).tap();
    await page.getByRole('slider', {name: '本章页码', exact: true}).press('End');
    await page.getByRole('button', {name: '前往此页', exact: true}).tap();
    await page.locator('.paged-reader-stack p[data-paragraph="1"]').waitFor();
    await more();
    await page.getByRole('button', {name: '搜索书中原文', exact: true}).tap();
    await page.getByRole('textbox', {name: '搜索书中原文', exact: true}).fill('lighthouse marker');
    await page.getByRole('complementary', {name:'目录与搜索'}).getByRole('button', {name: /The final lighthouse marker/}).tap();
    const passage = page.locator('.paged-reader-stack p[data-paragraph="1"]');
    await passage.waitFor();
    await page.setViewportSize({width: 824, height: 390});
    await wait(200);
    await passage.waitFor();
    await more();
    await page.getByRole('button', {name: '沉浸阅读', exact: true}).tap();
    await passage.waitFor();
    await page.getByRole('button', {name: '显示阅读工具', exact: true}).tap();
    await page.setViewportSize({width: 390, height: 824});
    await wait(200);
    await passage.waitFor();
  });

  await page.evaluate(() => {
    history.pushState({}, '', '/chinese?book=mobile-chinese');
    window.dispatchEvent(new Event('transight:native-route'));
  });
  await visiblePaper().waitFor();

  await test('Chinese selection toolbar fits at 320px and can cancel or confirm a cross-page highlight', async () => {
    await page.setViewportSize({width:320,height:824});
    await wait(200);
    await hold(await character(12));
    const menu=page.getByRole('toolbar',{name:'选文操作',exact:true});
    await assertToolbarClearOfSelection(menu);
    await assertSingleActionRow(menu);
    await page.screenshot({path:path.join(out,'chinese-selection-320.png')});
    await crossPage();
    await page.getByRole('button', {name:'取消选段',exact:true}).tap();
    assert.equal(await page.getByRole('button', {name:'跨页选择',exact:true}).count(),0);
    await hold(await character(12));
    await crossPage();
    await page.getByText('翻页后点选或长按终点', {exact: true}).waitFor();
    await nextPage();
    await hold(await character(26));
    await page.getByRole('button', {name: '确认选段', exact: true}).tap();
    await assertToolbarClearOfSelection(page.getByRole('toolbar', {name:'选文操作',exact:true}));
    await page.getByRole('button', {name: '划线', exact: true}).tap();
    await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'黄色'}).tap();
    const editor = page.locator('.zh-note-dialog');
    await editor.getByRole('textbox').fill('触屏选色后直接写批注');
    await editor.getByRole('button',{name:'保存批注',exact:true}).tap();
    await editor.waitFor({state:'hidden'});
    await page.waitForFunction(async () => {
      const {db, owner, chinese} = mobileFixture;
      const data = await db.localGet(owner, 'chinese:state:mobile-chinese');
      return data?.annotations.some(a => a.kind === 'highlight' && a.note === '触屏选色后直接写批注' && a.range.text.length > 50 &&
        a.range.text === chinese.chapters[0].paragraphs[0].slice(a.range.start.offset, a.range.end.offset));
    });
  });

  await page.setViewportSize({width:390,height:824});
  await wait(200);
  await test('Chinese opens content assist and its notes without moving the source position', async () => {
    const before = await firstFragment();
    await page.getByRole('button', {name: '打开 AI 助读', exact: true}).tap();
    await page.getByRole('tab', {name: '内容梳理', exact: true}).tap();
    await page.getByRole('button', {name: '本章梳理', exact: true}).waitFor();
    await page.screenshot({path: path.join(out, 'zh-assistant.png')});
    await page.getByRole('tab', {name: '笔记与书签', exact: true}).tap();
    const notes = page.getByRole('complementary', {name: '阅读笔记', exact:true});
    await notes.getByText('摘录与批注', {exact:true}).waitFor();
    await notes.getByRole('button', {name: '关闭笔记', exact: true}).tap();
    assert.equal(await firstFragment(), before);
  });

  await test('Cross-page touch selection survives a chapter boundary and saves its exact text', async () => {
    await page.getByRole('button',{name:'跳转本章页码',exact:true}).tap();
    await page.getByRole('slider',{name:'本章页码',exact:true}).press('End');
    await page.getByRole('button',{name:'前往此页',exact:true}).tap();
    await page.locator('.paged-reader-jump-sheet').waitFor({state:'hidden'});
    await hold(await character(12));
    await crossPage();
    await swipePage();
    await page.locator('.paged-reader-stack p[data-chapter="1"]').first().waitFor();
    await hold(await character(25));
    await page.getByRole('button',{name:'确认选段',exact:true}).tap();
    await page.getByRole('button',{name:'划线',exact:true}).tap();
    await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'蓝色'}).tap();
    const editor = page.locator('.zh-note-dialog');
    assert.equal(await editor.getByRole('textbox').inputValue(),'');
    await editor.getByRole('button',{name:'保存批注',exact:true}).tap();
    await editor.waitFor({state:'hidden'});
    await page.waitForFunction(async()=>{
      const {db,owner}=mobileFixture;
      const data=await db.localGet(owner,'chinese:state:mobile-chinese');
      return data?.annotations.some(item=>item.range?.start.chapter===0&&item.range?.end.chapter===1);
    });
    const exact=await page.evaluate(async()=>{
      const {db,owner,chinese}=mobileFixture;
      const data=await db.localGet(owner,'chinese:state:mobile-chinese');
      const range=data.annotations.find(item=>item.range?.start.chapter===0&&item.range?.end.chapter===1).range;
      const expected=chinese.chapters[0].paragraphs[0].slice(range.start.offset)+'\n'+chinese.chapters[1].paragraphs[0].slice(0,range.end.offset);
      return range.text===expected;
    });
    assert.equal(exact,true);
  });

  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  report();
} catch (error) {
  await page?.screenshot({path: path.join(out, 'failure.png')}).catch(() => {});
  report(error);
  throw error;
} finally {
  await browser?.close();
  await server?.close();
}
