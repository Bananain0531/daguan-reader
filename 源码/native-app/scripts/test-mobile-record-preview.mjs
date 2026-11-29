import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchPreviewSample} from './preview/research-sample.mjs';

const desktop = process.env.RECORD_LAYOUT === 'desktop';
const app = path.resolve(import.meta.dirname, '..');
const reader = path.resolve(app, '..').replaceAll('\\', '/');
const server = await createServer({root: app, configFile: path.join(app, 'vite.config.ts'), server: {host: '127.0.0.1', port: 0, hmr: false}});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser = await chromium.launch({channel: 'msedge', executablePath:process.env.EDGE_EXECUTABLE, headless: true});
  const context = await browser.newContext({viewport: desktop ? {width: 1365, height: 900} : {width: 390, height: 824}, isMobile: !desktop, hasTouch: !desktop});
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return /^https?:/.test(url.protocol) && url.origin !== origin ? route.abort() : route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.getByRole('heading', {name: '选择资料保存文件夹', exact: true}).waitFor();
  const keys = await page.evaluate(async ({reader, pdf}) => {
    const base = '/@fs/' + reader + '/lib/';
    const db = await import(base + 'local-data/database.ts');
    const disk = await import(base + 'local-data/disk-library.ts');
    const en = await import(base + 'local-data/library.ts');
    const zh = await import(base + 'local-data/chinese.ts');
    const annotations = await import(base + 'local-data/english-annotations.ts');
    const research = await import(base + 'research-storage.ts');
    const owner = 'mobile-record-test-' + crypto.randomUUID();
    const english = {id: 'record-english', title: 'Records test book', author: 'QA', format: 'TXT', chapters: [
      {id: 'earlier', title: 'Earlier English chapter', paragraphs: ['Old English excerpt. ' + 'Earlier text appears here. '.repeat(180)]},
      {id: 'resume', title: 'English resume chapter', paragraphs: ['Original English resume location. '.repeat(50)]},
    ]};
    const chinese = {id: 'record-chinese', title: '记录测试书', author: 'QA', format: 'TXT', chapters: [
      {id: 'earlier', title: '早期摘录章', paragraphs: ['较早的中文摘录。' + '这一段在靠前的章节。'.repeat(65)]},
      {id: 'resume', title: '原阅读进度章', paragraphs: ['中文继续阅读的原位置。'.repeat(50)]},
    ]};
    const now = Date.now();
    const start = {chapter: 0, paragraph: 0, offset: 0};
    const range = text => ({start, end: {...start, offset: text.length}, text});
    const mark = (id, contentRevision, range, note = '') => ({
      id, contentRevision, range, note, kind: note ? 'note' : 'highlight',
      color: 'yellow', createdAt: now, updatedAt: now,
    });

    const otherEnglish = {...english, id: 'record-other-english', title: 'A second book with a very long title — 每一本书都应该保留在列表里，不能被前一本书的大量记录挤掉'};
    await en.saveLocalBook(owner, otherEnglish, new Blob(['Second English fixture']));
    const otherAnnotations = await annotations.loadEnglishAnnotations(owner, otherEnglish);
    await annotations.mutateEnglishAnnotations(owner, otherEnglish, otherAnnotations.contentRevision, () => [
      {...mark('other-note', otherAnnotations.contentRevision, range('Old English excerpt.'), 'An older note from another book'), color:'green', createdAt: now - 1000, updatedAt: now - 1000},
    ]);
    const oldKey = 'english:annotations:' + otherEnglish.id;
    const legacy = await db.localGet(owner, oldKey);
    await db.localSet(owner, oldKey, {...legacy, annotations: legacy.annotations.map(item => ({...item, color: 'green'}))});
    await en.saveLocalBook(owner, english, new Blob(['English fixture']));
    await en.saveLocalPosition(owner, english, {chapter: 1, page: 0, paragraph: 0, offset: 0, pageCount: 5});
    const {contentRevision} = await annotations.loadEnglishAnnotations(owner, english);
    const marks = Array.from({length: 46}, (_, index) => ({
      ...mark('highlight-' + index, contentRevision, range('Old English excerpt.')),
      ...(index === 45 ? {color:'green', note:'Comment on green ink'} : {}),
      updatedAt: now + 1 + index,
    }));
    await annotations.mutateEnglishAnnotations(owner, english, contentRevision, () => [
      {id:'english-bookmark', kind:'bookmark', contentRevision, position:start,
        color:'yellow', note:'', createdAt:now, updatedAt:now},
      ...marks, mark('english-note', contentRevision, range('Old English excerpt.'), 'English note excluded by filter'),
    ]);

    await zh.saveLocalChineseBook(owner, chinese, new Blob(['中文测试原文件']));
    const state = await zh.getLocalChineseState(owner, chinese.id);
    await zh.patchLocalChineseState(owner, chinese.id, {
      contentRevision: state.contentRevision, position: {chapter: 1, paragraph: 0, offset: 0},
      annotations: [mark('chinese-note', state.contentRevision, range('较早的中文摘录。'), '早期章节的笔记'),
        {id:'chinese-bookmark', kind:'bookmark', contentRevision:state.contentRevision, position:start,
          color:'yellow', note:'', createdAt:now, updatedAt:now}],
    });
    const bytes = Uint8Array.from(atob(pdf), character => character.charCodeAt(0));
    const paper = await research.importResearchPaper(owner, new File([bytes], 'Temporary record PDF.pdf', {type: 'application/pdf'}));
    await research.updateResearchPaper(owner, paper.id, {
      page: 3, pageCount: 3, lastOpenedAt: now, zoom: 'fit', relativeTop: 0,
      highlights: [
        {id:'pdf-highlight', color:'pink', quote:'Marked figure', note:'Figure commentary', createdAt:now,
          segments:[{page:1,text:'Marked figure',rects:[{x:.1,y:.12,width:.2,height:.04}]}]},
        {id:'pdf-blank', color:'pink', quote:'Silent marked figure', note:'', createdAt:now,
          segments:[{page:1,text:'Silent marked figure',rects:[{x:.1,y:.25,width:.2,height:.04}]}]},
      ], notes: [{id: 'pdf-note', page: 1, color:'yellow', quote: 'Independent document reading', content: 'First-page PDF note', createdAt: now},
        {id: 'pdf-bookmark', kind: 'bookmark', page: 2, relativeTop: 0.3, color: 'blue', quote: '', content: 'PDF lookup', createdAt: now}],
    });
    window.recordFixture = {db, owner};
    disk.useBrowserLibrary(owner);
    return {en: 'english:entry:' + english.id, zh: 'chinese:state:' + chinese.id, pdf: 'research:paper:' + paper.id};
  }, {reader, pdf: researchPreviewSample().pdf});

  const snapshot = () => page.evaluate(async keys => {
    const {db, owner} = window.recordFixture;
    return Promise.all(Object.values(keys).map(key => db.localGet(owner, key)));
  }, keys);
  const before = await snapshot();
  const records = page.locator('[data-hub-page=records]');
  const landing = page.locator('[data-record-view=books]');
  const book = page.locator('[data-record-view=book]');
  const detail = page.locator('[data-record-view=detail]');
  const tab = label => landing.getByRole('button', {name: label, exact: true});
  const filter = landing.getByRole('combobox', {name: '按记录类型筛选'});
  const colorFilter = landing.getByRole('combobox', {name:'按标记颜色筛选'});
  const button = (el, label) => el.getByRole('button', {name: label, exact: true});
  const activate = locator => desktop ? locator.click() : locator.tap();
  const systemBack = () => page.evaluate(() => window.transightHandleAndroidBack());
  const bookBack = () => activate(button(book, '返回笔记与摘录'));
  const detailBack = () => activate(button(detail, '返回本书记录'));
  const readerBack = () => activate(button(page, '返回阅读记录'));
  const paper = page.locator('.paged-reader-stack [data-reader-page]');
  const jump = button(detail, '查看原文');
  const changePage = button(page, '下一页');
  async function searchFor(text, pdf = false, withKeyboardResize = false) {
    await activate(page.locator('.reader-directory-trigger:visible'));
    const directory = page.getByRole('complementary', {name:'目录与搜索'});
    await activate(directory.getByRole('tab', {name:'搜索'}));
    await directory.getByRole('textbox', {name: pdf ? '搜索论文关键词' : '搜索书中原文'}).fill(text);
    const viewport = page.viewportSize();
    if (withKeyboardResize && !desktop) {
      await page.setViewportSize({...viewport, height: viewport.height - 285});
      await page.waitForTimeout(550);
    }
    await activate(directory.locator('.zh-search-results button').first());
    if (withKeyboardResize && !desktop) await page.setViewportSize(viewport);
    await directory.waitFor({state:'hidden'});
  }
  const rows = book.locator('.mobile-record-list > li');

  await activate(button(page, desktop ? '笔记与摘录' : '记录'));
  await activate(tab('全部'));
  const books = landing.locator('.records-book-toggle');
  const primaryBook = books.filter({hasText: 'Records test book'});
  await primaryBook.waitFor();
  assert.equal(await books.count(), 4);
  assert.equal(await records.locator('.mobile-record-list > li:visible').count(), 0);
  assert.equal(await filter.isVisible(), true);
  assert.equal(await landing.getByRole('button', {name: /^筛选/}).count(), 0);
  await primaryBook.focus();
  await page.keyboard.press('Enter');
  await book.getByRole('heading', {name: 'Records test book', exact: true}).waitFor();
  assert.equal(await landing.isVisible(), false);
  assert.equal(await filter.isVisible(), false);
  await bookBack();
  await primaryBook.waitFor();
  assert.equal(await primaryBook.evaluate(el => el === document.activeElement), true);
  console.log('PASS Keyboard entry to a separate book page and return to the book list');

  await activate(tab('英文'));
  await filter.selectOption('书签');
  await activate(button(landing, '清除筛选'));
  assert.equal(await filter.inputValue(), '');
  const otherBook = books.filter({hasText: 'A second book with a very long title'});
  await otherBook.waitFor();
  assert.equal(await landing.getByRole('combobox', {name: '按书筛选'}).count(), 0);
  await filter.selectOption('笔记');
  await colorFilter.selectOption('green');
  assert.equal(await books.count(), 1);
  await activate(primaryBook);
  const greenNote = book.getByRole('button', {name: /Comment on green ink/});
  await greenNote.getByRole('img', {name:'绿色'}).waitFor();
  await activate(greenNote);
  await detail.getByText('Comment on green ink', {exact:true}).waitFor();
  await detail.getByRole('img', {name:'绿色'}).waitFor();
  await detail.locator('blockquote').getByText('Old English excerpt.', {exact:true}).waitFor();
  await detailBack();
  await bookBack();
  await colorFilter.selectOption('none');
  assert.equal(await books.count(), 2);
  await activate(otherBook);
  const oldNote = book.getByRole('button', {name: /An older note from another book/});
  await oldNote.waitFor();
  assert.equal(await oldNote.getByRole('img').count(), 0);
  await bookBack();
  await activate(button(landing, '清除筛选'));
  await filter.selectOption('高亮');
  await activate(primaryBook);
  assert.equal(await rows.count(), 40);
  await activate(button(book, '显示更多记录'));
  assert.equal(await rows.count(), 46);

  const last = book.getByRole('button', {name: /Old English excerpt/}).last();
  await last.scrollIntoViewIfNeeded();
  const scrollTop = await records.evaluate(el => el.scrollTop);
  assert.ok(scrollTop > 0);
  await activate(last);
  await detail.getByRole('heading', {name: '高亮', exact: true}).waitFor();
  await detail.getByText('Old English excerpt.', {exact: true}).waitFor();
  assert.equal(await book.isVisible(), false);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await paper.count(), 0);
  if (desktop) await detailBack();
  else assert.equal(await systemBack(), true);
  await last.waitFor();
  assert.equal(await last.evaluate(el => el === document.activeElement), true);
  assert.equal(await records.evaluate(el => el.scrollTop), scrollTop);
  await activate(last);
  await activate(jump);
  await paper.getByText(/Old English excerpt/).waitFor();
  await searchFor('Original English resume location');
  await paper.getByText(/Original English resume location/).waitFor();
  await activate(changePage);
  assert.equal(await button(page, '确认跳转此页').count(), 0);
  if (desktop) await readerBack();
  else assert.equal(await systemBack(), true);
  await detail.getByText('Old English excerpt.', {exact: true}).waitFor();
  await detailBack();
  await last.waitFor();
  assert.equal(await rows.count(), 46);
  assert.equal(await records.evaluate(el => el.scrollTop), scrollTop);
  assert.equal(await book.getByText('English note excluded by filter').count(), 0);
  await bookBack();
  assert.equal(await filter.inputValue(), '高亮');
  assert.deepEqual(await snapshot(), before);
  console.log('PASS Single-click detail, anchored English source, Back stack, filter, list position and saved progress');

  await filter.selectOption('书签');
  await activate(primaryBook);
  await activate(book.getByRole('button', {name: /Old English excerpt/}));
  const entry = detail.locator('.record-entry-detail');
  await entry.waitFor();
  await entry.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const centered = await entry.evaluate(el => {
    const page = el.closest('[data-record-view=detail]');
    const area = page.getBoundingClientRect(), card = el.getBoundingClientRect();
    const nav = page.querySelector('.record-entry-nav').getBoundingClientRect();
    return Math.abs((card.left - area.left) - (area.left + page.clientWidth - card.right)) < 2
      && Math.abs(card.left - nav.left) < 2;
  });
  assert.equal(centered, true, 'The record should be centered within the reading area');
  if (process.env.RECORD_SCREENSHOT) await page.screenshot({path: process.env.RECORD_SCREENSHOT, animations: 'disabled'});
  const jumpBefore = await jump.boundingBox();
  await activate(button(detail, '重命名'));
  const field = detail.getByLabel('书签名称');
  await field.waitFor();
  assert.deepEqual(await jump.boundingBox(), jumpBefore, 'Renaming must not move the source action');
  await field.fill('未保存的名字');
  if (desktop) await page.keyboard.press('Escape');
  else assert.equal(await systemBack(), true);
  await field.waitFor({state:'hidden'});
  await activate(button(detail, '重命名'));
  assert.equal(await field.inputValue(), '');
  await field.fill('早期论点');
  await activate(button(detail, '保存名称'));
  await detail.getByText('早期论点', {exact:true}).waitFor();
  await detailBack();
  await activate(book.getByRole('button', {name:/早期论点/}));
  await detail.locator('blockquote').getByText(/Old English excerpt/).waitFor();
  await activate(button(detail, '重命名'));
  await detail.getByLabel('书签名称').fill('');
  await activate(button(detail, '保存名称'));
  await detail.getByRole('button',{name:'重命名'}).waitFor();
  await detailBack();
  await book.getByRole('button', {name:/Old English excerpt/}).waitFor();
  await bookBack();
  assert.deepEqual(await snapshot(), before);
  console.log('PASS Existing bookmark has an excerpt, can be renamed and can return to the automatic excerpt');

  await activate(tab('中文'));
  await filter.selectOption('笔记');
  await colorFilter.selectOption('none');
  await activate(books.filter({hasText: '记录测试书'}));
  assert.equal(await rows.getByRole('img').count(), 0);
  await activate(book.getByRole('button', {name: /早期章节的笔记/}));
  await detail.getByText('早期章节的笔记', {exact: true}).waitFor();
  await detail.getByText('较早的中文摘录。', {exact: true}).waitFor();
  assert.equal(await detail.getByRole('img').count(), 0);
  await activate(jump);
  await paper.getByText(/较早的中文摘录/).waitFor();
  await searchFor('中文继续阅读的原位置');
  await paper.getByText(/中文继续阅读的原位置/).waitFor();
  assert.equal(await button(page, '确认跳转此页').count(), 0);
  await readerBack();
  await detail.getByText('早期章节的笔记', {exact: true}).waitFor();
  await detailBack();
  await bookBack();
  assert.equal(await tab('中文').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await snapshot(), before);
  console.log('PASS Chinese note, quotation and annotated chapter, return to the same record');

  await activate(tab('科研'));
  await colorFilter.selectOption('none');
  await activate(books.filter({hasText: 'Temporary record PDF'}));
  await activate(book.getByRole('button', {name: /First-page PDF note/}));
  await detail.getByText('First-page PDF note', {exact: true}).waitFor();
  await activate(jump);
  const pdfPage = page.getByRole('spinbutton', {name: '论文页码', exact: true});
  await page.waitForFunction(() => {
    const input = document.querySelector('[aria-label="论文页码"]');
    return input && !input.disabled && input.value === '1';
  });
  await searchFor('Synthetic data for visual review only', true);
  await activate(button(page, '论文下一页'));
  assert.equal(await pdfPage.inputValue(), '2');
  assert.equal(await button(page, '确认跳转此页').count(), 0);
  await readerBack();
  await detail.getByText('First-page PDF note', {exact: true}).waitFor();
  await detailBack();
  if (desktop) await bookBack();
  else assert.equal(await systemBack(), true);
  await tab('科研').waitFor();
  assert.equal(await tab('科研').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await snapshot(), before);
  assert.equal(await colorFilter.inputValue(), 'none');
  await colorFilter.selectOption('pink');
  await filter.selectOption('笔记');
  await activate(books.filter({hasText:'Temporary record PDF'}));
  assert.equal(await rows.count(), 1);
  await activate(book.getByRole('button', {name:/Figure commentary/}));
  await detail.locator('blockquote').getByText('Marked figure', {exact:true}).waitFor();
  await detail.getByText('Figure commentary', {exact:true}).waitFor();
  await detailBack();
  await bookBack();
  await filter.selectOption('高亮');
  await activate(books.filter({hasText:'Temporary record PDF'}));
  assert.equal(await rows.count(), 2);
  await activate(book.getByRole('button', {name:/Silent marked figure/}));
  await detail.locator('blockquote').getByText('Silent marked figure', {exact:true}).waitFor();
  assert.equal(await detail.locator('.record-entry-note').count(), 0);
  await detailBack();
  await bookBack();
  await filter.selectOption('书签');
  await colorFilter.selectOption('blue');
  await activate(books.filter({hasText: 'Temporary record PDF'}));
  assert.equal(await rows.count(), 1);
  await book.getByRole('img', {name: '蓝色'}).waitFor();
  await activate(book.getByRole('button', {name: /PDF lookup/}));
  await activate(button(detail, '重命名'));
  await detail.getByLabel('书签名称').fill('第二页数据');
  await activate(button(detail, '保存名称'));
  await detail.getByText('第二页数据', {exact: true}).waitFor();
  await detailBack();
  await bookBack();
  console.log('PASS Research source, uncolored legacy notes, bookmark color and renaming across record views');

  await activate(tab('中文'));
  await filter.selectOption('书签');
  await activate(books.filter({hasText:'记录测试书'}));
  await activate(book.getByRole('button', {name:/较早的中文摘录/}));
  await activate(button(detail, '重命名'));
  await detail.getByLabel('书签名称').fill('回头再读');
  await activate(button(detail, '保存名称'));
  await detail.getByText('回头再读', {exact:true}).waitFor();
  const [, renamedBook] = await snapshot();
  assert.deepEqual(renamedBook.position, before[1].position);
  assert.equal(renamedBook.lastReadAt, before[1].lastReadAt);
  assert.equal(renamedBook.annotations.find(item => item.id === 'chinese-bookmark').note, '回头再读');
  await detailBack();
  await bookBack();

  await activate(button(page, desktop ? '返回书库' : '书库'));
  await activate(button(page, '继续阅读 Records test book'));
  await paper.getByText(/Original English resume location/).waitFor();
  const openBookmark = async () => {
    if (desktop) await activate(button(page, '打开阅读记录'));
    else {
      await activate(button(page, '更多阅读操作'));
      await activate(button(page, '笔记与书签'));
    }
    const panel = page.getByRole('complementary', {name: '英文笔记与书签'});
    await activate(button(panel, '书签'));
    const row = panel.getByRole('button', {name:/Old English excerpt/});
    await activate(row);
    await panel.getByRole('heading', {name:'书签'}).waitFor();
    await paper.getByText(/Original English resume location/).waitFor();
    await activate(button(panel,'返回列表'));
    assert.equal(await row.evaluate(el=>el===document.activeElement),true);
    await activate(row);
    await activate(button(panel,'查看原文'));
    await paper.getByText(/Old English excerpt/).waitFor();
  };
  const controls = page.getByRole('group', {name:'临时回看'});
  const persistedEnglish = () => page.evaluate(async key => {
    const {db, owner} = window.recordFixture;
    const {chapter, page, paragraph, offset} = await db.localGet(owner, key);
    return {chapter, page, paragraph, offset};
  }, keys.en);
  await openBookmark();
  await activate(changePage);
  // Longer than the normal 400 ms autosave debounce.
  await page.waitForTimeout(700);
  assert.equal((await persistedEnglish()).chapter, 1);
  await activate(button(controls, '返回原页'));
  await paper.getByText(/Original English resume location/).waitFor();
  await openBookmark();
  await activate(changePage);
  await activate(button(controls, '确认跳转此页'));
  await controls.waitFor({state:'hidden'});
  await page.waitForFunction(async key => {
    const {db, owner} = window.recordFixture;
    const entry = await db.localGet(owner, key);
    return entry.chapter === 0 && entry.page === 1 && entry.offset > 0;
  }, keys.en);
  assert.deepEqual(errors, []);
  console.log('PASS Unconfirmed bookmark browsing preserves the shelf position; confirming page two saves its actual anchor');

  const englishOrigin = await persistedEnglish();
  await searchFor('Original English resume location', false, true);
  await activate(changePage);
  await page.waitForTimeout(700);
  assert.deepEqual(await persistedEnglish(), englishOrigin);
  await activate(button(controls,'返回原页'));
  await controls.waitFor({state:'hidden'});
  await searchFor('Original English resume location');
  await activate(changePage);
  await activate(button(controls,'确认跳转此页'));
  await page.waitForFunction(async key => {
    const {db, owner} = window.recordFixture;
    const saved = await db.localGet(owner,key);
    return saved.chapter === 1 && saved.offset > 0 && saved.page === 1;
  },keys.en);
  console.log('PASS English search results preserve the original location until the visible page is confirmed');

  const fixtureOwner = await page.evaluate(() => window.recordFixture.owner);
  await page.goto(origin + '/chinese?book=record-chinese');
  await paper.getByText(/中文继续阅读的原位置/).waitFor();
  if (desktop) await activate(button(page,'打开笔记'));
  else {
    await activate(button(page,'更多阅读操作'));
    await activate(button(page,'笔记与书签'));
  }
  const chinesePanel = page.getByRole('complementary',{name:'阅读笔记'});
  const firstRow = chinesePanel.locator('.panel-record-row').first();
  const noteHeight = (await firstRow.boundingBox()).height;
  await activate(firstRow);
  await chinesePanel.getByRole('heading',{name:'笔记',exact:true}).waitFor();
  await paper.getByText(/中文继续阅读的原位置/).waitFor();
  if (desktop) await page.keyboard.press('Escape');
  else assert.equal(await systemBack(),true);
  await firstRow.waitFor();
  assert.equal(await firstRow.evaluate(el=>el===document.activeElement),true);
  await activate(chinesePanel.getByRole('tab',{name:'书签'}));
  assert.equal((await firstRow.boundingBox()).height,noteHeight);
  await activate(firstRow);
  await activate(button(chinesePanel,'查看原文'));
  await paper.getByText(/较早的中文摘录/).waitFor();
  await activate(button(controls,'返回原页'));
  await paper.getByText(/中文继续阅读的原位置/).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS Chinese note and bookmark rows have equal height, open a detail and retain the original reading position');
  const chinesePosition = () => page.evaluate(async ({reader, owner, key}) => {
    const db = await import('/@fs/' + reader + '/lib/local-data/database.ts');
    return (await db.localGet(owner,key)).position;
  }, {reader, owner:fixtureOwner, key:keys.zh});
  const chineseOrigin = await chinesePosition();
  await searchFor('较早的中文摘录');
  await activate(changePage);
  await page.waitForTimeout(700);
  assert.deepEqual(await chinesePosition(), chineseOrigin);
  await activate(button(controls,'返回原页'));
  await paper.getByText(/中文继续阅读的原位置/).waitFor();
  await searchFor('较早的中文摘录');
  await activate(changePage);
  await activate(button(controls,'确认跳转此页'));
  await controls.waitFor({state:'hidden'});
  await page.waitForFunction(async ({reader,owner,key}) => {
    const db=await import('/@fs/'+reader+'/lib/local-data/database.ts');
    const {position}=await db.localGet(owner,key);
    return position.chapter === 0 && position.offset > 0;
  },{reader,owner:fixtureOwner,key:keys.zh});
  console.log('PASS Chinese search results preserve the original location until the visible page is confirmed');
} finally {
  await browser?.close();
  await server.close();
}
