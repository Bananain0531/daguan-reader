import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.TRANSIGHT_RESEARCH_ORIGIN || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname));
const output = path.resolve('.sites-runtime/platform-vision-ui'); fs.mkdirSync(output, {recursive: true});
const platform = {source: 'platform', configured: true, model: 'deepseek-v4-pro', visionModel: 'deepseek-flash', hasKey: false, revision: 'qa-platform', platformConfigured: true};
let connection = {...platform}, page, report;
const providerCalls = [], visionCalls = [], errors = [], remoteCalls = [], blockedAI = [], checks = [], profiles = new Map();
const browser = await chromium.launch({channel: process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge', headless: true});
const resultFor = payload => ({title: 'QA 图像分析（模拟）', answer: 'QA_PLATFORM_RESULT: ' + payload.question,
  sections: [{heading: 'QA 来源', content: '仅测试实际图片、历史对话和界面，不代表模型分析。', pages: [payload.page]}],
  citedPages: [payload.page], scope: '本地模拟模型响应，无付费调用。'});
async function check(name, action) {await action(); checks.push(name); console.log('PASS: ' + name);}
async function settled(number) {
  await page.waitForFunction(number => document.querySelector('.rpv-page')?.getAttribute('aria-busy') === 'false' && document.querySelector('input[aria-label="论文页码"]')?.value === String(number), number, {timeout: 45000});
}
async function selectImage(number) {
  const input = page.getByLabel('论文页码', {exact: true}); await input.fill(String(number)); await input.press('Enter'); await settled(number);
  await page.locator('.rpv-viewport').evaluate(node => {node.scrollTop = 0;});
  await page.getByRole('button', {name: '框选图表', exact: true}).click(); const bounds = await page.getByLabel('框选图表区域', {exact: true}).boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .12, bounds.y + bounds.height * .13); await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .68, bounds.y + bounds.height * .3, {steps: 8}); await page.mouse.up();
  await page.locator('.research-image-selection img').waitFor();
}
async function ask(question) {await page.locator('#research-image-question').fill(question); await page.locator('.research-question-form').getByRole('button').click();}
async function closeSettings() {await page.keyboard.press('Escape'); await page.getByLabel('AI 接口设置', {exact: true}).waitFor({state: 'detached'});}
try {
  const context = await browser.newContext({viewport: {width: 1500, height: 1050}});
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if (/^https?:/.test(url.protocol) && url.origin !== origin) {remoteCalls.push(url.origin); return route.abort();}
    const json = (value, status = 200) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(value)});
    if (url.pathname === '/api/analysis/provider') {
      const body = method === 'GET' || method === 'DELETE' ? null : request.postDataJSON();
      providerCalls.push({method, body});
      if (method === 'GET') return json({connection, profiles: [...profiles.values()]});
      if (method === 'POST') {
        if (body.test === 'vision') return json({vision: {status: body.source === 'custom' ? 'unavailable' : 'available', message: body.source === 'custom' ? 'QA_CUSTOM_IMAGE_UNAVAILABLE' : 'QA_PLATFORM_FLASH_IMAGE_AVAILABLE'}});
        return json({connected: true, model: body.source === 'platform' ? platform.model : body.model});
      }
      if (method === 'DELETE') {connection = {...platform}; return json({connection, profiles: [...profiles.values()]});}
      const profile = {source: 'custom', configured: true, model: body.model, visionModel: body.visionModel, baseUrl: body.baseUrl, service: body.service, hasKey: true,
        revision: 'qa-custom-' + providerCalls.length, platformConfigured: true, webSearch: false, searchProtocol: 'none'};
      profiles.set(profile.service, profile);
      if (method === 'PATCH') return json({profile});
      if (method === 'PUT') {connection = profile; return json({connection});}
      throw new Error('Unexpected provider mutation ' + method);
    }
    if (url.pathname === '/api/research/vision') {
      const payload = request.postDataJSON(); visionCalls.push({source: connection.source, model: connection.model, visionModel: connection.visionModel, payload});
      return connection.source === 'custom' ? json({error: 'QA_CUSTOM_IMAGE_FAILURE_NO_FALLBACK'}, 502) : json({result: resultFor(payload)});
    }
    if (/^\/api\/(research$|analysis|chat)/.test(url.pathname)) {blockedAI.push(url.pathname); return route.abort();}
    return route.continue();
  });
  page = await context.newPage(); page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/login', {waitUntil: 'domcontentloaded'});
  const account = 'pvi_' + Date.now().toString(36) + '_' + randomBytes(3).toString('hex');
  const registered = await context.request.post(origin + '/api/auth/sign-up/username', {headers: {Origin: origin}, data: {username: account, password: 'QA-' + randomBytes(20).toString('hex')}});
  assert.ok(registered.ok(), `Fresh local QA signup failed (${registered.status()}).`);
  await page.goto(origin + '/research', {waitUntil: 'domcontentloaded'}); await page.locator('.research-empty').waitFor({timeout: 45000});
  await page.getByRole('button', {name: 'AI 接口', exact: true}).click();
  const settings = page.getByLabel('AI 接口设置', {exact: true}); await settings.waitFor();
  await page.waitForFunction(() => document.querySelector('.ai-connection-settings')?.getAttribute('aria-busy') === 'false');
  await check('fresh research account exposes platform image capability without internal model, search or billing implementation copy', async () => {
    assert.equal(await settings.getByRole('button', {name: '平台默认', exact: true}).getAttribute('aria-pressed'), 'true');
    assert.doesNotMatch(await settings.innerText(), /deepseek-flash|Tesseract|WASM|OCR\s*引擎|平台额度|联网/i); assert.match(await settings.innerText(), /图像理解/);
    assert.equal(connection.model, 'deepseek-v4-pro'); assert.equal(connection.visionModel, 'deepseek-flash');
    assert.equal(await settings.getByLabel('API 密钥', {exact: true}).count(), 0);
    assert.equal(await settings.getByRole('button', {name: '检测图像理解', exact: true}).isEnabled(), true);
    assert.equal(providerCalls.some(value => value.method !== 'GET'), false, 'A fresh account must not require a saved personal API profile.');
  });
  await check('platform image check sends only platform source and vision test, then reports usable', async () => {
    await settings.getByRole('button', {name: '检测图像理解', exact: true}).click();
    await settings.getByText('QA_PLATFORM_FLASH_IMAGE_AVAILABLE', {exact: true}).waitFor();
    const body = providerCalls.filter(value => value.method === 'POST').at(-1).body;
    assert.deepEqual(body, {source: 'platform', test: 'vision'});
    const row = settings.locator('p[data-state="available"]').filter({hasText: '图像理解'}); assert.equal(await row.count(), 1); assert.match(await row.innerText(), /可用/);
    await page.screenshot({path: path.join(output, 'platform-image-check.png'), fullPage: true});
  });
  await closeSettings();
  await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles(path.resolve('public/samples/the-letter.pdf')); await settled(1);
  await check('platform default accepts actual image questions and preserves cross-page conversation with prior raster attachments', async () => {
    await selectImage(1); await ask('QA_PLATFORM_FIRST'); await page.getByText('QA_PLATFORM_RESULT: QA_PLATFORM_FIRST', {exact: true}).waitFor();
    const first = visionCalls.at(-1); assert.equal(first.source, 'platform'); assert.equal(first.model, 'deepseek-v4-pro'); assert.equal(first.visionModel, 'deepseek-flash'); assert.match(first.payload.image.dataUrl, /^data:image\/png;base64/);
    await selectImage(2); await ask('QA_PLATFORM_CROSS_PAGE'); await page.getByText('QA_PLATFORM_RESULT: QA_PLATFORM_CROSS_PAGE', {exact: true}).waitFor();
    const next = visionCalls.at(-1); assert.equal(next.source, 'platform'); assert.equal(next.payload.page, 2); assert.equal(next.payload.previousImages.length, 1);
    assert.equal(next.payload.previousImages[0].image.dataUrl, first.payload.image.dataUrl); assert.ok(next.payload.history.some(value => value.content.includes('QA_PLATFORM_FIRST')));
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), 2); assert.equal(await page.locator('#research-image-question').inputValue(), '');
  });
  await page.getByRole('button', {name: 'AI 接口', exact: true}).click(); await settings.waitFor();
  await page.waitForFunction(() => document.querySelector('.ai-connection-settings')?.getAttribute('aria-busy') === 'false');
  await check('custom image model remains separate from custom text model and checks use the custom configuration', async () => {
    await settings.getByRole('button', {name: '自定义接口', exact: true}).click();
    await settings.getByLabel('服务商', {exact: true}).selectOption('generic');
    await settings.getByLabel('接口地址', {exact: true}).fill('https://qa-provider.example/v1');
    await settings.getByLabel('模型名称', {exact: true}).fill('qa-text-pro');
    await settings.getByLabel('图像理解模型', {exact: true}).fill('qa-vision-flash');
    await settings.getByLabel('API 密钥', {exact: true}).fill('qa-fake-key-never-call');
    assert.equal(await settings.locator('fieldset.ai-search-settings').count(), 0);
    assert.equal(await settings.getByRole('button', {name: '检测联网', exact: true}).count(), 0);
    assert.doesNotMatch(await settings.innerText(), /联网/);
    await settings.getByRole('button', {name: '检测图像理解', exact: true}).click();
    await settings.getByText('QA_CUSTOM_IMAGE_UNAVAILABLE', {exact: true}).waitFor();
    const body = providerCalls.filter(value => value.method === 'POST').at(-1).body;
    assert.equal(body.source, 'custom'); assert.equal(body.test, 'vision'); assert.equal(body.model, 'qa-text-pro'); assert.equal(body.visionModel, 'qa-vision-flash');
    assert.equal(await settings.locator('p[data-state="unavailable"]').filter({hasText: '图像理解'}).count(), 1);
    await settings.getByRole('button', {name: '保存并使用', exact: true}).click();
    await settings.getByText('已保存并启用，后续查询将使用此接口。', {exact: true}).waitFor();
    assert.equal(connection.source, 'custom'); assert.equal(connection.model, 'qa-text-pro'); assert.equal(connection.visionModel, 'qa-vision-flash');
    assert.equal(await settings.getByLabel('API 密钥', {exact: true}).inputValue(), '');
  });
  await closeSettings();
  await check('custom image failure preserves custom source and question without client fallback to platform', async () => {
    const before = visionCalls.length, providerBefore = providerCalls.length;
    await ask('QA_CUSTOM_FAILURE_QUESTION'); await page.getByText('QA_CUSTOM_IMAGE_FAILURE_NO_FALLBACK', {exact: true}).waitFor();
    await page.waitForTimeout(300); assert.equal(visionCalls.length, before + 1); assert.equal(visionCalls.at(-1).source, 'custom');
    assert.equal(connection.source, 'custom'); assert.equal(await page.locator('#research-image-question').inputValue(), 'QA_CUSTOM_FAILURE_QUESTION');
    assert.equal(providerCalls.slice(providerBefore).some(value => value.method === 'DELETE' || value.body?.source === 'platform'), false);
    await page.screenshot({path: path.join(output, 'custom-image-failure-no-fallback.png'), fullPage: true});
  });
  await check('no real model calls, external requests or browser runtime errors', async () => {assert.deepEqual(errors, []); assert.deepEqual(remoteCalls, []); assert.deepEqual(blockedAI, []);});
  report = {status: 'passed', account, checks, errors, remoteCalls, blockedAI,
    providerCalls: providerCalls.map(value => ({method: value.method, source: value.body?.source, test: value.body?.test, model: value.body?.model, visionModel: value.body?.visionModel})),
    visionCalls: visionCalls.map(value => ({source: value.source, model: value.model, visionModel: value.visionModel, page: value.payload.page, priorImages: value.payload.previousImages?.length || 0}))};
  console.log(JSON.stringify(report, null, 2));
} catch (error) {report = {status: 'failed', error: error.stack, checks, errors, remoteCalls, blockedAI}; process.exitCode = 1; await page?.screenshot({path: path.join(output, 'failure.png'), fullPage: true}).catch(() => {}); console.error(error);}
finally {if (report) fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close();}
