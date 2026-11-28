// Verify the local appearance picker and the preview gallery against a synthetic library.
import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const origin = process.env.READER_PREVIEW_ORIGIN || 'http://127.0.0.1:1439';
const catalog = ['ink-study','xijie-print','neon-dusk','jade-ferry','ink-wash','mucha-garden','summer-coast','cyber-port'];
const removed = ['jiangnan-mist','qinglv-mountains','neon-collage','monkey-king','vintage-journal','cozy-dream','y2k-chrome'];
const source = '/@fs/' + path.resolve(import.meta.dirname,'../..').replaceAll('\\','/');
const preview = origin + '/?design=4&layout=desktop';
const browser = await chromium.launch({channel:'msedge',executablePath:process.env.EDGE_EXECUTABLE});
try {
  const ctx = await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'});
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.protocol.startsWith('http') && url.origin !== origin ? route.abort() : route.continue();
  });
  await page.goto(origin + '/design-preview?view=skins&skin=cozy-dream');
  await page.getByRole('button',{name:'青山渡',exact:true}).waitFor();
  assert.deepEqual(await page.locator('#skin option').evaluateAll(nodes => nodes.map(node => node.value)), catalog);
  assert.equal(await page.locator('#skin').inputValue(), 'ink-study');
  assert.equal(await page.locator('.skin-gallery button').count(), catalog.length);
  await page.getByRole('button',{name:'海街盛夏',exact:true}).click();
  await page.frameLocator('iframe').locator('html[data-app-skin="summer-coast"] .reading-shelf').waitFor();

  await page.goto(preview + '&skin=neon-dusk');
  await page.locator('html[data-app-skin="neon-dusk"] .reading-shelf').waitFor();
  await page.goto(preview + '&skin=monkey-king');
  await page.locator('html[data-app-skin="ink-study"] .reading-shelf').waitFor();
  await page.getByRole('button',{name:'阅读设置',exact:true}).filter({visible:true}).click();
  await page.getByRole('tab',{name:'外观',exact:true}).click();
  await page.locator('.reading-skins-disclosure summary').click();
  const options = page.locator('[data-skin-option]');
  assert.deepEqual(await options.evaluateAll(nodes => nodes.map(node => node.dataset.skinOption)), catalog);
  for (const skin of catalog) {
    await page.locator('[data-skin-option="' + skin + '"]').click();
    await page.locator('html[data-app-skin="' + skin + '"] [data-skin-option="' + skin + '"][aria-pressed="true"]').waitFor();
  }
  assert.equal(await page.locator('html').getAttribute('data-reading-paper'), 'default');
  await page.getByRole('button',{name:'海盐笺',exact:true}).click();
  await page.locator('html[data-app-skin="cyber-port"][data-reading-paper="sea-salt-paper"]').waitFor();
  await page.getByRole('button',{name:'夜航笺',exact:true}).click();
  await page.locator('html[data-app-skin="cyber-port"][data-reading-paper="nightline-paper"]').waitFor();
  await page.locator('[data-skin-option="mucha-garden"]').click();
  await page.locator('html[data-app-skin="mucha-garden"][data-reading-paper="nightline-paper"]').waitFor();
  await page.goto(preview);
  await page.locator('html[data-app-skin="mucha-garden"][data-reading-paper="nightline-paper"] .reading-shelf').waitFor();

  const states = await page.evaluate(async ({source,removed}) => {
    const {localMutate} = await import(source + '/lib/local-data/database.ts');
    const {readReaderSkins} = await import(source + '/lib/reader-skins.ts');
    const owner = 'design-preview-v4';
    const actual = [];
    for (const skin of removed) {
      await localMutate(owner,'preferences:skin',()=>({version:1,skin,paper:'mist-paper',shelfMotion:'off'}));
      actual.push(await readReaderSkins(owner));
    }
    return actual;
  }, {source,removed});
  for (const state of states) assert.deepEqual(state,{version:1,skin:'ink-study',paper:'mist-paper',shelfMotion:'off'});
  await page.reload();
  await page.locator('html[data-app-skin="ink-study"][data-reading-paper="mist-paper"][data-shelf-motion="off"] .reading-shelf').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS eight local skins, preview gallery, independent and persisted paper selection, and seven legacy fallbacks');
} finally {
  await browser.close();
}
