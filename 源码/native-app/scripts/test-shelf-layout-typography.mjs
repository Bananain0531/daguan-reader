import assert from 'node:assert/strict';
import {mkdir, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const nativeRoot = fileURLToPath(new URL('..', import.meta.url));
const sourceRoot = path.resolve(nativeRoot, '..').replaceAll('\\', '/');
const resultDir = path.join(nativeRoot, 'test-results', 'shelf-layout-typography');
const modes = [
  {name: 'english', href: '/', selector: '.bookshelf.reading-shelf', prefix: 'english:entry:', query: 'Synthetic book', sort: 'title'},
  {name: 'chinese', href: '/chinese', selector: '.zh-shelf', prefix: 'chinese:state:', query: '合成书籍', sort: 'imported'},
  {name: 'research', href: '/research', selector: '.research-shelf', prefix: 'research:paper:', query: 'Synthetic paper', sort: 'recent'},
];
const dataModule = '/@fs/' + sourceRoot + '/lib/local-data/database.ts';
let server, browser;
const traces = [];
const external = [];
const errors = [];

try {
  server = await createServer({
    root: nativeRoot,
    configFile: path.join(nativeRoot, 'vite.config.ts'),
    server: {host: '127.0.0.1', port: 0, hmr: false},
    plugins: [{
      name: 'shelf-switch-synthetic-disk-latency',
      enforce: 'pre',
      transform(source, id) {
        if (id.endsWith('/lib/local-data/file-store.ts')) return source.replace(
          /(export async function hasLocalFiles[^\r\n]*\{)\r?\n/,
          "$1\n  await globalThis.__shelfDelayRead?.('research:file-check');\n",
        );
        if (!id.endsWith('/lib/local-data/database.ts')) return;
        return source.replace(
          /(export async function localList[^\r\n]*\{)\r?\n/,
          '$1\n  await globalThis.__shelfDelayRead?.(prefix);\n',
        );
      },
    }],
  });
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const playwrightModule = process.env.PLAYWRIGHT_MODULE ??
    'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
  const {chromium} = await import(playwrightModule.startsWith('file:') ? playwrightModule : pathToFileURL(playwrightModule));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const context = await browser.newContext({
    viewport: {width: 1366, height: 900},
    reducedMotion: 'reduce',
    ...(process.env.TRANSIGHT_TEST_RECORD_VIDEO ? {recordVideo: {dir: resultDir, size: {width: 1366, height: 900}}} : {}),
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (/^https?:$/.test(url.protocol) && (url.origin !== origin || url.pathname.startsWith('/api/'))) {
      external.push(url.origin + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript(modes => {
    if(!localStorage.getItem('transight.open.library-selection'))localStorage.setItem('transight.open.library-selection','qa-shelf-local');
    const pending = new Map();
    window.__shelfProbe = {
      reads: [],
      frames: [],
      pause(prefix) {
        let resume;
        const promise = new Promise(resolve => {resume = resolve;});
        pending.set(prefix, {promise, resume});
      },
      resume(prefix) {
        pending.get(prefix)?.resume();
        pending.delete(prefix);
      },
      start(selector) {
        cancelAnimationFrame(this.raf);
        this.frames = [];
        const tick = () => {
          const shelf = document.querySelector(selector);
          const grid = shelf?.querySelector('.reading-shelf-grid');
          const shelfTop = shelf?.getBoundingClientRect().top;
          const card = grid && Array.from(grid.querySelectorAll('.reading-shelf-card')).find(item =>
            item.getBoundingClientRect().bottom > shelfTop,
          );
          this.frames.push({
            shelf: !!shelf,
            loading: !!shelf?.querySelector('.reading-shelf-placeholder-grid'),
            grid: !!grid,
            continue: !!shelf?.querySelector('.reading-shelf-continue'),
            tools: !!shelf?.querySelector('.reading-shelf-tools'),
            y: grid?.getBoundingClientRect().y ?? null,
            card: card?.dataset.bookId ?? null,
            cardY: card?.getBoundingClientRect().y ?? null,
            scrollTop: shelf?.scrollTop ?? null,
          });
          this.raf = requestAnimationFrame(tick);
        };
        this.raf = requestAnimationFrame(tick);
      },
      stop() {
        cancelAnimationFrame(this.raf);
        return this.frames;
      },
    };
    window.__shelfDelayRead = prefix => {
      window.__shelfProbe.reads.push(prefix);
      return pending.get(prefix)?.promise;
    };
    const params = new URLSearchParams(location.search);
    const mode = modes.find(value => value.href === location.pathname);
    if (mode && params.has('cold')) window.__shelfProbe.pause(mode.prefix);
    if (mode && ['cold', 'book', 'paper'].some(key => params.has(key))) window.__shelfProbe.start(mode.selector);
  }, modes);

  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.locator('.bookshelf .shelf-import').waitFor();
  assert.equal(await page.locator('.bookshelf .reading-shelf-card').count(), 0, 'a fresh library should start empty');
  assert.equal(await page.getByRole('button', {name: '原创示例', exact: true}).count(), 0);
  await mkdir(resultDir, {recursive: true});
  // Closing the picker with Escape must leave the preprocessing sheet open.
  await page.getByRole('button', {name: 'AI 深度预处理', exact: true}).click();
  const preparation = page.getByRole('dialog', {name: 'AI 深度预处理'});
  const shelfPicker = preparation.getByRole('combobox', {name: '预处理书架'});
  await shelfPicker.press('Space');
  await page.getByRole('option', {name: '中文书架', exact: true}).waitFor();
  await page.keyboard.press('Escape');
  await shelfPicker.waitFor();
  await shelfPicker.press('Space');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await preparation.getByRole('combobox', {name: '选择文献'}).waitFor();
  await page.keyboard.press('Escape');
  await preparation.waitFor({state: 'hidden'});
  const emptyGeometry = [];
  for (const width of [1366, 390]) {
    await page.setViewportSize({width, height: 900});
    await page.evaluate(mobile => {document.documentElement.toggleAttribute('data-mobile-layout', mobile);window.dispatchEvent(new Event('transight:mobile-layout-change'));}, width < 768);
    let baseline;
    for (const mode of modes) {
      const switcher = page.locator('nav[aria-label="阅读模式"] a[href="' + mode.href + '"]');
      if (await switcher.count()) await switcher.click();
      const shelf = page.locator(mode.selector);
      await shelf.locator('.shelf-import').waitFor();
      assert.equal(await page.locator('.app-brand').count(), 0);
      assert.equal(await shelf.locator('.reading-shelf-continue.is-empty').count(), 1);
      assert.equal(await shelf.locator('.reading-shelf-continue strong').innerText(), '当前书架为空');
      assert.equal(await shelf.locator('.reading-shelf-empty').count(),0);
      assert(await shelf.evaluate(el => el.scrollHeight <= el.clientHeight + 1), mode.name + ' empty shelf needlessly scrolls');
      const geometry = await shelf.evaluate(el => {
        const rect = selector => {
          const r = el.querySelector(selector).getBoundingClientRect();
          return {x:r.x,y:r.y,width:r.width,height:r.height};
        };
        return {
          header:rect('.reading-shelf-heading'),
          importButton:rect('.shelf-heading-import'),
          preprocessButton:el.querySelector('.preprocess-button') ? rect('.preprocess-button') : null,
          title:rect('.library-shelf-title'),
          tools:rect('.reading-shelf-tools'),
          empty:rect('.reading-shelf-continue'),
          add:rect('.shelf-import'),
          scrollHeight:el.scrollHeight,
        };
      });
      const {header, importButton, title} = geometry;
      assert(Math.abs(importButton.x + importButton.width - header.x - header.width) <= 1, 'Import aligns to the right edge');
      assert(importButton.x >= title.x + title.width && Math.abs(importButton.y + importButton.height / 2 - title.y - title.height / 2) <= 1,
        'Import and the shelf title share a row');
      if (width < 768) {
        const preprocess = geometry.preprocessButton;
        assert(preprocess && preprocess.x + preprocess.width <= importButton.x, 'Preprocessing precedes import');
        assert(Math.abs(preprocess.y + preprocess.height / 2 - importButton.y - importButton.height / 2) <= 1, 'Shelf actions share one row');
      }
      if (baseline) for (const key of ['tools','empty','add']) {
        for (const axis of ['x','y','width','height']) assert.ok(
          Math.abs(geometry[key][axis] - baseline[key][axis]) <= 1,
          mode.name + ' empty shelf differs at ' + width + ': ' + key + '.' + axis,
        );
      }
      else baseline = geometry;
      emptyGeometry.push({width,mode:mode.name,geometry});
      await page.screenshot({path:path.join(resultDir, 'empty-' + width + '-' + mode.name + '.png')});
    }
  }
  await page.setViewportSize({width:1366,height:900});
  await page.evaluate(() => {document.documentElement.removeAttribute('data-mobile-layout');window.dispatchEvent(new Event('transight:mobile-layout-change'));});
  await page.locator('nav[aria-label="阅读模式"] a[href="/"]').click();

  // Use real local storage with a fresh browser profile and synthetic data.
  const fixtures = await page.evaluate(async ({dataModule, sourceRoot}) => {
    const db = await import(dataModule);
    const english = await import('/@fs/' + sourceRoot + '/lib/local-data/library.ts');
    const chinese = await import('/@fs/' + sourceRoot + '/lib/local-data/chinese.ts');
    const research = await import('/@fs/' + sourceRoot + '/lib/research-storage.ts');
    const owner = db.activeLocalWorkspace();

    function pdf(index) {
      const stream = 'BT /F1 18 Tf 50 300 Td (Synthetic paper ' + index + ') Tj ET';
      const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
      ];
      let content = '%PDF-1.4\n';
      const offsets = [];
      for (const [i, object] of objects.entries()) {
        offsets.push(content.length);
        content += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
      }
      const xref = content.length;
      content += 'xref\n0 6\n0000000000 65535 f \n' +
        offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
        'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
      return new File([content], 'Synthetic paper ' + index + '.pdf', {type: 'application/pdf'});
    }

    let firstPaper, secondPaper;
    for (let index = 0; index < 15; index++) {
      const book = {
        id: 'synthetic-' + index, title: 'Synthetic book ' + index, author: 'Fixture', format: 'TXT',
        chapters: [{id: 'chapter-1', title: 'Chapter 1', paragraphs: ['An opening passage.', 'A second paragraph.']}],
      };
      const text = new Blob(['Chapter 1\nAn opening passage.\nA second paragraph.'], {type: 'text/plain'});
      await english.saveLocalBook(owner, book, text);
      const zhBook = {...book, id: 'zh-' + book.id, title: '合成书籍 ' + index};
      await chinese.saveLocalChineseBook(owner, zhBook, text);
      const paper = await research.importResearchPaper(owner, pdf(index));
      if (index === 1) secondPaper = paper.id;
      if (index === 0) {
        firstPaper = paper.id;
      }
    }
    const enEntries = await english.listLocalBooks(owner);
    const zhEntries = await chinese.listLocalChineseBooks(owner);
    if (enEntries.filter(entry=>entry.lastReadAt).length !== 0 || zhEntries.filter(entry=>entry.lastReadAt).length !== 0) throw new Error('Only opened/read books should have reading history');
    return {english: 'synthetic-0', chinese: 'zh-synthetic-0', research: firstPaper, secondPaper};
  }, {dataModule, sourceRoot});

  async function moveTo(mode) {
    if(await page.locator(mode.selector).count())return;
    await page.locator('nav[aria-label="阅读模式"] a[href="' + mode.href + '"]').click();
    await page.locator(mode.selector).waitFor();
  }

  for(const mode of modes) {
    await moveTo(mode);
    const shelf=page.locator(mode.selector);
    assert.equal(await shelf.locator('.reading-shelf-continue strong').innerText(),'选择一本书，开始阅读');
    const geometry=await shelf.locator('.reading-shelf-continue').boundingBox();
    const empty=emptyGeometry.find(item=>item.width===1366&&item.mode===mode.name).geometry.empty;
    assert(Math.abs(geometry.height-empty.height)<=1&&Math.abs(geometry.y-empty.y)<=1,'Unread hero changed empty hero geometry');
    assert.equal(await shelf.locator('.reading-shelf-heading').evaluate(n=>getComputedStyle(n,'::before').backgroundImage),'none');
  }
  await page.evaluate(async ({dataModule,sourceRoot,fixtures})=>{
    const db=await import(dataModule),owner=db.activeLocalWorkspace();
    const en=await import('/@fs/'+sourceRoot+'/lib/local-data/library.ts'),zh=await import('/@fs/'+sourceRoot+'/lib/local-data/chinese.ts');
    const research=await import('/@fs/'+sourceRoot+'/lib/research-storage.ts');
    await en.saveLocalPosition(owner,await en.getLocalBook(owner,fixtures.english),{chapter:0,page:0});
    const state=await zh.getLocalChineseState(owner,fixtures.chinese);
    await zh.patchLocalChineseState(owner,fixtures.chinese,{contentRevision:state.contentRevision,expectedVersion:state.version,position:{chapter:0,paragraph:1,offset:0}});
    await research.updateResearchPaper(owner,fixtures.research,{lastOpenedAt:Date.now(),page:1});
    const entry=await db.localGet(owner,'english:entry:synthetic-14');
    await db.localSet(owner,'english:entry:synthetic-14',{...entry,title:'A very long synthetic book title that must stay readable and aligned when switching between bookshelf views',author:'A lengthy synthetic author name for layout verification'});
  },{dataModule,sourceRoot,fixtures});
  console.log('PASS empty and unread shelves share the same skin hero geometry without heading artwork');
  // Exercise a larger library in the same isolated browser. Populate metadata
  // as one import and publish once, just like an archive merge.
  await page.setViewportSize({width:1366,height:900});
  await page.goto(origin);
  await page.locator('.bookshelf .reading-shelf-card').first().waitFor();
  await page.evaluate(async ({dataModule, fixtures}) => {
    const db = await import(dataModule);
    const owner = db.activeLocalWorkspace();
    const prefixes = [
      ['english:entry:', fixtures.english], ['chinese:entry:', fixtures.chinese],
      ['chinese:state:', fixtures.chinese], ['research:paper:', fixtures.research],
    ];
    const templates = await Promise.all(prefixes.map(([prefix,id])=>db.localGet(owner,prefix+id)));
    const store = await db.openLocalDatabase();
    await new Promise((resolve,reject) => {
      const tx = store.transaction('records','readwrite');
      for (let i=0;i<220;i++) {
        for (const [index,[prefix]] of prefixes.entries()) {
          const id = prefix==='research:paper:' ? 'pdf-'+(i+1).toString(16).padStart(64,'0') : 'perf-'+i;
          const value = {...templates[index],...(prefix==='chinese:state:'?{bookId:id}:{id}),title:'Library benchmark '+i,updatedAt:i};
          const key = prefix+id;
          tx.objectStore('records').put({id:owner+'\0'+key,workspace:owner,key,value});
        }
      }
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });
    db.announceLocalArchiveMerge(owner);
  }, {dataModule,fixtures});
  for (const mode of modes) {
    if (!await page.locator(mode.selector).count()) await moveTo(mode);
    const shelf = page.locator(mode.selector);
    await shelf.locator('.reading-shelf-more').waitFor({state:'attached'});
    const count = await shelf.locator('.reading-shelf-card').count();
    assert.ok(count>=24&&count<=48,mode.name+' mounted too many cards on the first screen: '+count);
    if (mode.name==='research') await shelf.locator('.reading-shelf-position [title*="原文件缺失"]').first().waitFor();
  }
  // The view setting belongs to this library and mode, and table rows preserve
  // the existing open/actions handlers and the bounded 24-book batch renderer.
  const reviewDir=path.resolve(nativeRoot,'../../.impeccable/review/reader-next-20261127');
  await mkdir(reviewDir,{recursive:true});
  for (const mode of modes) {
    await moveTo(mode);
    const shelf=page.locator(mode.selector);
    await shelf.evaluate(el=>{el.scrollTop=0;});
    assert.equal(await shelf.getAttribute('data-shelf-view'),'cards');
    await shelf.getByRole('button',{name:'表格视图',exact:true}).click();
    await shelf.locator('.shelf-table-open').first().waitFor();
    const columns=await shelf.evaluate(el=>{
      const header=[...el.querySelectorAll('.shelf-table-heading>span')].map(n=>n.getBoundingClientRect().x);
      const row=el.querySelector('.shelf-table-row');
      const cells=[...row.querySelectorAll('.shelf-table-open>*'),row.querySelector('.reading-shelf-card-actions')].map(n=>n.getBoundingClientRect().x);
      return {header,cells};
    });
    assert.ok(columns.header.every((x,i)=>Math.abs(x-columns.cells[i])<1),mode.name+' table columns are not aligned '+JSON.stringify(columns));
    assert(await shelf.locator('.reading-shelf-card-actions button').count()>0,'Table retains book actions');
    assert(await shelf.locator('.reading-shelf-more').count(),'Large table retains pagination');
  }
  await moveTo(modes[0]);
  await page.getByRole('button',{name:'卡片视图',exact:true}).click();
  await page.reload();
  await page.locator('.bookshelf[data-shelf-view="cards"] .reading-shelf-card').first().waitFor();
  for(const mode of modes.slice(1)) {
    await moveTo(mode);
    await page.locator(mode.selector+'[data-shelf-view="table"] .shelf-table-open').first().waitFor();
  }
  console.log('PASS three independent shelf views persist across reload and preserve aligned columns/actions/pagination');
  await moveTo(modes[0]);
  await page.getByRole('button',{name:'表格视图',exact:true}).click();
  for(const width of [1366,1024,390]) {
    await page.setViewportSize({width,height:900});
    await page.evaluate(mobile=>{document.documentElement.toggleAttribute('data-mobile-layout',mobile);window.dispatchEvent(new Event('transight:mobile-layout-change'));},width===390);
    for(const theme of ['light','dark']) {
      await page.evaluate(theme=>document.documentElement.setAttribute('data-app-theme',theme),theme);
      await page.locator('.bookshelf').evaluate(el=>{el.scrollTop=0;});
      const toolbar=await page.locator('.bookshelf').evaluate(el=>{const a=el.querySelector('.reading-shelf-tools>label').getBoundingClientRect(),b=el.querySelector('.shelf-view-toggle').getBoundingClientRect();return {searchY:a.y,iconsY:b.y};});
      assert(Math.abs(toolbar.searchY-toolbar.iconsY)<=3,'View controls must remain beside search at '+width+': '+JSON.stringify(toolbar));
      await page.screenshot({path:path.join(reviewDir,`shelf-table-${width}-${theme}.png`)});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Shelf must not overflow the window');
    }
  }
  await page.setViewportSize({width:1366,height:900});
  await page.evaluate(()=>{document.documentElement.removeAttribute('data-mobile-layout');document.documentElement.setAttribute('data-app-theme','light');window.dispatchEvent(new Event('transight:mobile-layout-change'));});
  await page.evaluate(async ({dataModule,sourceRoot})=>{
    const db=await import(dataModule),owner=db.activeLocalWorkspace();
    const en=await import('/@fs/'+sourceRoot+'/lib/local-data/library.ts');
    const zh=await import('/@fs/'+sourceRoot+'/lib/local-data/chinese.ts');
    const common={author:'Synthetic typography QA',format:'TXT',chapters:[{id:'one',title:'Typography anchor',paragraphs:['A stable source anchor survives font weight, width, spacing, and margin changes. '.repeat(180),'End.']}]};
    await en.saveLocalBook(owner,{...common,id:'type-english',title:'Typography English'},new Blob(['Synthetic original']));
    await zh.saveLocalChineseBook(owner,{...common,id:'type-chinese',title:'排版锚点合成验证',chapters:[{id:'one',title:'排版锚点',paragraphs:['阅读位置属于原来的文字，不应随字号、边距或加粗而变化。'.repeat(220),'结尾。']}]},new Blob(['合成原文']));
    const old={appearance:{theme:'paper'},english:{font:'serif',fontSize:20,lineHeight:1.9},chinese:{font:'song',fontSize:20,lineHeight:1.9,width:740,indent:true},research:{defaultFit:'width',pageBrightness:1}};
    await db.localSet(owner,'preferences:reading',{preferences:old,revision:8,legacyAdopted:false});
  },{dataModule,sourceRoot});
  for(const [mode,id,language] of [['english','type-english','英文'],['chinese','type-chinese','中文']]) {
    await page.goto(origin+(mode==='english'?'/':'/chinese')+'?book='+id);
    await page.locator('.paged-reader-stack [data-reader-page]').waitFor();
    await page.getByRole('button',{name:'下一页',exact:true}).click();
    await page.getByRole('button',{name:'下一页',exact:true}).click();
    const readAnchor=()=>page.evaluate(async ({dataModule,mode,id})=>{
      const db=await import(dataModule),v=await db.localGet(db.activeLocalWorkspace(),(mode==='english'?'english:entry:':'chinese:state:')+id);
      const p=mode==='english'?v:v.position;
      return {chapter:p.chapter,paragraph:p.paragraph,offset:p.offset};
    },{dataModule,mode,id});
    let before;
    for(let attempt=0;attempt<100;attempt++) {
      before=await readAnchor();
      if(before.offset>0)break;
      await page.waitForTimeout(100);
    }
    assert(before.offset>0,mode+' initial page position did not save: '+JSON.stringify(before));
    await page.getByRole('button',{name:'阅读设置',exact:true}).click();
    await page.getByRole('button',{name:language+'正文加粗',exact:true}).click();
    await page.getByRole('button',{name:'增大'+language+'字号',exact:true}).click();
    for(const label of [language+'行距',language+'正文宽度',language+'左右边距']) {
      const slider=page.getByRole('slider',{name:label,exact:true});await slider.focus();await slider.press('End');await slider.press('ArrowLeft');
    }
    const edges=await page.locator('.reading-settings-sheet').locator('.reading-font-controls,.reading-choice-segments,.reading-choice-trigger,input[type="range"],.reading-audio-toggle').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return [r.x,r.right];}));
    assert(edges.every(([left,right])=>Math.abs(left-edges[0][0])<1&&Math.abs(right-edges[0][1])<1),'Setting control columns differ '+JSON.stringify(edges));
    for(const width of [1366,1024,390]) {
      await page.setViewportSize({width,height:900});
      await page.evaluate(mobile=>{document.documentElement.toggleAttribute('data-mobile-layout',mobile);window.dispatchEvent(new Event('transight:mobile-layout-change'));},width===390);
      for(const theme of ['light','dark']) {
        await page.evaluate(theme=>document.documentElement.setAttribute('data-app-theme',theme),theme);
        await page.screenshot({path:path.join(reviewDir,`settings-${mode}-${width}-${theme}.png`)});
      }
    }
    await page.getByRole('button',{name:'关闭阅读设置',exact:true}).click();
    await page.setViewportSize({width:1366,height:900});
    await page.evaluate(()=>{document.documentElement.removeAttribute('data-mobile-layout');window.dispatchEvent(new Event('transight:mobile-layout-change'));});
    await page.waitForTimeout(500);
    assert.deepEqual(await readAnchor(),before,mode+' typography reflow changed the source reading anchor');
    assert.equal(await page.locator('.paged-reader-stack .paged-reader-content').evaluate(n=>getComputedStyle(n).fontWeight),'700');
    await page.reload();
    await page.locator('.paged-reader-stack [data-reader-page]').waitFor();
    await page.waitForTimeout(150);
    assert.deepEqual(await readAnchor(),before,mode+' reload lost the source reading anchor');
  }
  console.log('PASS legacy reading preferences upgrade and typography changes preserve source anchors and aligned controls');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await writeFile(path.join(reviewDir,'shelf-settings-report.json'),JSON.stringify({status:'PASS',emptyGeometry,errors,external},null,2));
  await context.close();
} catch(error) {
  await mkdir(resultDir,{recursive:true});
  await writeFile(path.join(resultDir,'layout-typography-failure.json'),JSON.stringify({error:error.message,external,errors},null,2));
  throw error;
} finally { await browser?.close();await server?.close(); }
