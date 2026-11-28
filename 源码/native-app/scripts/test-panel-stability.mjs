// Measure the production drawers in an isolated preview library, including the compact phone layout.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const origin = process.env.TRANSIGHT_PREVIEW_ORIGIN || 'http://127.0.0.1:1439';
const screenshots = path.resolve(import.meta.dirname, '../test-results/panel-stability');
mkdirSync(screenshots, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });

async function frames(locator, parts) {
  return locator.evaluate((el, selectors) => selectors.map(selector => {
    const part = selector ? el.querySelector(selector) : el;
    if (!part) throw new Error('Missing panel part ' + selector);
    const { x, y, width, height } = part.getBoundingClientRect();
    return [x, y, width, height].map(Math.round);
  }), parts);
}

function sameFrame(actual, expected, label) {
  for (let part = 0; part < expected.length; part++) {
    assert.ok(actual[part].every((n, i) => Math.abs(n - expected[part][i]) <= 1),
      label + ' ' + JSON.stringify({ actual, expected }));
  }
}

async function settled(panel) {
  await panel.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    for (let parent = el; parent; parent = parent.parentElement) {
      await Promise.allSettled(parent.getAnimations().map(animation => animation.finished));
    }
  });
}

async function checkSettings(page, phone, label) {
  const button = name => page.getByRole('button', { name, exact: true });
  if (phone) await button('设置').click();
  await button('阅读设置').click();
  const sheet = page.getByRole('dialog', { name: '阅读设置', exact: true });
  await sheet.waitFor();
  await settled(sheet);
  const fixed = ['', '.reading-settings-title-row', '.reading-settings-save-state',
    '.reading-settings-close', '[role=tablist]', '[role=tabpanel]:not([hidden])'];
  const baseline = await frames(sheet, fixed);
  const check = async title => sameFrame(await frames(sheet, fixed), baseline, label + ' ' + title);
  await sheet.getByRole('tab', { name: '外观', exact: true }).click();
  await check('appearance');
  await sheet.locator('.reading-skins-disclosure summary').click();
  await check('opened skin picker');
  const selector = '.reading-skin-options';
  const gridBase = await sheet.locator(selector).evaluate(el => [el.offsetWidth, el.offsetHeight]);
  const options = sheet.locator('[data-skin-option]');
  const ids = await options.evaluateAll(els => els.map(el => el.dataset.skinOption));
  assert.ok(ids.includes('xijie-print') && ids.includes('jade-ferry'));
  for (const id of ids) {
    await sheet.locator('[data-skin-option="' + id + '"]').click();
    await page.waitForFunction(skin => document.documentElement.dataset.appSkin === skin, id);
    await check('skin ' + id);
    assert.deepEqual(await sheet.locator(selector).evaluate(el => [el.offsetWidth, el.offsetHeight]), gridBase);
    if (id === 'xijie-print') {
      await page.screenshot({ path: path.join(screenshots, label + '-skin.png'), animations: 'disabled' });
    }
  }
  await sheet.getByRole('tab', { name: '阅读', exact: true }).click();
  await check('reading again');
  if (phone) {
    const mode = sheet.getByRole('combobox', { name: '设置阅读模式' });
    for (const name of ['科研阅读', '中文阅读', '英语阅读']) {
      await mode.click();
      await page.getByRole('option', { name, exact: true }).click();
      await check(name);
    }
  }
  if (await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    assert.ok(await sheet.locator('[role=tablist]').evaluate(el => parseFloat(getComputedStyle(el, '::before').transitionDuration) < .001));
    assert.equal(await sheet.locator('[role=tabpanel]:not([hidden])').evaluate(el => getComputedStyle(el).animationName), 'none');
  }
  assert.equal(await sheet.evaluate(el => el.scrollTop), 0);
  await button('关闭阅读设置').click();
  await sheet.waitFor({ state: 'hidden' });
  console.log(label, 'settings frame and eight skins', baseline[0]);
}

async function checkAssistant(page, layout, mode) {
  const phone = layout === 'phone';
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(origin + '/?layout=' + layout + '&design=4&skin=ink-study&reader=' + mode);
  if (mode === 'english') {
    await page.locator('.reading-shelf-continue').click();
    await button(phone ? '打开 AI 助读' : '打开阅读助手').click();
  } else if (mode === 'novel') {
    if (!phone) {
      await page.locator('a[href="/chinese"]').filter({ visible: true }).click();
      await page.locator('.reading-shelf-continue').click();
    }
    await button(phone ? '打开 AI 助读' : '打开AI助手').click();
  } else {
    await button('AI 助读').click();
  }
  const assistant = page.locator('.reader-assistant').filter({ visible: true });
  await assistant.waitFor();
  await settled(assistant);
  const parts = ['', '.reader-assistant-nav'];
  const baseline = await frames(assistant, parts);
  const choices = assistant.locator('.reader-assistant-nav > button');
  const count = await choices.count();
  for (let i = 0; i < count; i++) {
    const choice = choices.nth(i);
    if (await choice.getAttribute('aria-label') === '笔记与书签') continue;
    await choice.click();
    sameFrame(await frames(assistant, parts), baseline, layout + ' ' + mode + ' tab ' + i);
    const summaryChoices = assistant.locator('.summary-mode-choices button');
    if (await summaryChoices.count() && mode !== 'research') {
      const summaryBase = await frames(assistant, [...parts, '.summary-mode-choices']);
      for (const tab of await summaryChoices.all()) {
        await tab.click();
        const composer = assistant.locator('textarea').filter({visible:true}).last();
        if (phone && await composer.count()) {
          const input = await composer.boundingBox();
          assert.ok(input && input.y >= baseline[0][1] && input.y + input.height <= page.viewportSize().height + 1,
            mode + ' composer must stay inside the phone viewport ' + JSON.stringify(input));
        }
        sameFrame(await frames(assistant, [...parts, '.summary-mode-choices']), summaryBase, mode + ' ' + await tab.innerText());
      }
    }
  }
  const closeAssistant = { english:'收起阅读助手', novel:'关闭AI助手', research:'收起科研助手' };
  await assistant.getByRole('button', { name:closeAssistant[mode], exact:true }).click();
  await assistant.waitFor({state:'hidden'});

  await page.locator('.reader-directory-trigger').filter({visible:true}).click();
  const directory = page.locator('#reader-directory');
  await settled(directory);
  const directoryParts = ['', '[role=tablist]'];
  const directoryBase = await frames(directory, directoryParts);
  for (const name of ['搜索', '目录']) {
    await directory.getByRole('tab', {name,exact:true}).click();
    sameFrame(await frames(directory, directoryParts), directoryBase, mode + ' ' + name);
  }
  await button('关闭目录').click();

  if (phone) await button('更多阅读操作').click();
  const openNotes = { english:'打开阅读记录', novel:'打开笔记', research:'阅读笔记' };
  await button(phone ? '笔记与书签' : openNotes[mode]).click();
  const tabs = page.locator('.en-notes-tabs, .zh-side-panel .zh-panel-tabs').filter({visible:true});
  const notes = tabs.locator('..');
  await settled(notes);
  const noteParts = ['', mode === 'novel' ? '.zh-panel-tabs' : '.en-notes-tabs'];
  const notesBase = await frames(notes, noteParts);
  for (const index of [1, 0]) {
    await tabs.locator('button').nth(index).click();
    sameFrame(await frames(notes, noteParts), notesBase, mode + ' notes ' + index);
  }
}

try {
  for (const [label, width, height, phone, reducedMotion] of [
    ['desktop', 1440, 900, false, 'no-preference'], ['phone', 390, 844, true, 'no-preference'],
    ['compact', 320, 580, true, 'reduce'], ['landscape', 844, 390, true, 'no-preference'],
  ]) {
    if (process.env.PANEL_TEST_LAYOUT && process.env.PANEL_TEST_LAYOUT !== label) continue;
    const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return /^https?:$/.test(url.protocol) && url.origin !== origin ? route.abort() : route.continue();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(10000);
    const layout = phone ? 'phone' : 'desktop';
    await page.goto(origin + '/?layout=' + layout + '&design=4&skin=jade-ferry');
    let scene = 'settings';
    try {
      await checkSettings(page, phone, label);
      for (const mode of ['english', 'novel', 'research']) {
        scene = mode;
        await checkAssistant(page, layout, mode);
      }
    } catch (error) {
      await page.screenshot({ path:path.join(screenshots, label + '-failure.png') });
      console.error(label, scene, page.url(), errors);
      throw error;
    }
    assert.deepEqual(errors, []);
    console.log(label, 'assistant tabs and content panels stable');
    await context.close();
  }
} finally {
  await browser.close();
}
