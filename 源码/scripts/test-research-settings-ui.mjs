import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
const out = path.resolve('.sites-runtime/research-settings-ui'); fs.mkdirSync(out, {recursive: true});
fs.writeFileSync(path.join(out, 'harness.jsx'), String.raw`
import React from 'react';
import {createRoot} from 'react-dom/client';
import AIConnectionSettings from '../../components/ai-connection-settings';
const root=createRoot(document.querySelector('#root'));
const platform={source:'platform',configured:true,platformConfigured:true,model:'deepseek-v4-pro',visionModel:'deepseek-flash',hasKey:false,revision:'qa-platform'};
const qwen={source:'custom',configured:true,platformConfigured:true,service:'qwen',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',model:'qwen-plus',visionModel:'qwen-vl-plus',hasKey:true,webSearch:true,searchProtocol:'qwen',revision:'qa-qwen-1'};
const generic={...qwen,service:'generic',baseUrl:'https://qa-proxy.example/v1/chat/completions',model:'qa-generic',visionModel:'qa-generic-vision',revision:'qa-generic-1'};
let active={...qwen},mode='research',mount=0,revision=0;
const profiles=new Map([['qwen',qwen],['generic',generic]]),calls=[];
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
window.fetch=async(url,options={})=>{
 if(new URL(String(url),location.href).pathname!=='/api/analysis/provider')throw Error('Unexpected test request '+url);
 const method=options.method||'GET',body=options.body?JSON.parse(options.body):null;calls.push({method,body});
 if(method==='GET')return json({connection:active,profiles:[...profiles.values()]});
 if(method==='POST')return body.test==='vision'?json({vision:{status:'available',message:'QA_IMAGE_CHECK_AVAILABLE'}}):body.test==='search'?json({search:{status:'available',message:'QA_SEARCH_AVAILABLE',sources:[]}}):json({connected:true,model:active.model});
 if(method==='DELETE'){active={...platform};return json({connection:active,profiles:[...profiles.values()]});}
 const profile={source:'custom',configured:true,platformConfigured:true,service:body.service,baseUrl:body.baseUrl,model:body.model,visionModel:body.visionModel,hasKey:true,webSearch:body.webSearch,searchProtocol:body.searchProtocol,revision:'qa-'+(++revision)};
 profiles.set(profile.service,profile);
 if(method==='PATCH')return json({profile});
 if(method==='PUT'){active=body.source==='platform'?{...platform}:profile;return json({connection:active});}
 throw Error('Unexpected mutation '+method);
};
function render(){root.render(<main className="qa-settings"><AIConnectionSettings key={mount} ownerId="qa-research-settings-owner" {...(mode==='default'?{}:{mode})}/></main>);}
window.qa={calls,get active(){return active;},setMode(value){mode=value;mount++;render();},platform(){active={...platform};mount++;render();}};
render();
`);
await build({entryPoints: [path.join(out, 'harness.jsx')], bundle: true, outfile: path.join(out, 'harness.js'), format: 'esm', platform: 'browser', jsx: 'automatic', define: {'process.env.NODE_ENV': '"production"'}, tsconfig: path.resolve('tsconfig.json'), logLevel: 'silent'});
const css = await postcss([tailwind()]).process(fs.readFileSync('app/globals.css', 'utf8'), {from: path.resolve('app/globals.css')});
fs.writeFileSync(path.join(out, 'styles.css'), css.css + '\nhtml,body{height:auto!important;overflow:auto!important}.qa-settings{width:min(420px,100%);margin:20px auto;background:white;padding:22px;border:1px solid #dce5d9}');
const server = http.createServer((request, response) => {
  const filename = path.join(out, path.basename(new URL(request.url, 'http://localhost').pathname));
  if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) {response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end('<!doctype html><html><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"><div id="root"></div><script type="module" src="/harness.js"></script></html>'); return;}
  response.setHeader('Content-Type', filename.endsWith('.css') ? 'text/css' : 'text/javascript'); response.end(fs.readFileSync(filename));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port, errors = [], remoteCalls = [], checks = [];
const browser = await chromium.launch({channel: process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge', headless: true});
let page, report;
async function check(name, action) {await action(); checks.push(name); console.log('PASS: ' + name);}
async function ready() {await page.waitForFunction(() => document.querySelector('.ai-connection-settings')?.getAttribute('aria-busy') === 'false');}
async function noResearchSearch(settings) {
  assert.equal(await settings.locator('fieldset.ai-search-settings').count(), 0);
  assert.equal(await settings.getByLabel('联网协议', {exact: true}).count(), 0);
  assert.equal(await settings.getByLabel('需要资料时允许联网搜索', {exact: true}).count(), 0);
  assert.equal(await settings.getByRole('button', {name: '检测联网', exact: true}).count(), 0);
  assert.doesNotMatch(await settings.innerText(), /联网|deepseek-flash|Tesseract|WASM|OCR\s*引擎|平台额度/i);
}
try {
  const context = await browser.newContext({viewport: {width: 950, height: 1000}});
  await context.route('**/*', route => {const url = new URL(route.request().url()); if (/^https?:/.test(url.protocol) && url.origin !== origin) {remoteCalls.push(url.origin); return route.abort();} return route.continue();});
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin); await ready(); const settings = page.getByLabel('AI 接口设置', {exact: true});
  await check('research hides all custom search fields, status and copy while retaining saved account preferences', async () => {
    await noResearchSearch(settings);
    assert.equal(await settings.getByLabel('模型名称', {exact: true}).inputValue(), 'qwen-plus');
    assert.equal(await settings.getByLabel('图像理解模型', {exact: true}).inputValue(), 'qwen-vl-plus');
    assert.equal(await page.evaluate(() => window.qa.active.webSearch), true); assert.equal(await page.evaluate(() => window.qa.active.searchProtocol), 'qwen');
  });
  await check('research model edits preserve the reader search toggle and protocol in every save request', async () => {
    await settings.getByLabel('模型名称', {exact: true}).fill('qwen-research-edited');
    await settings.getByRole('button', {name: '保存并使用', exact: true}).click();
    await settings.getByText('已保存并启用，后续查询将使用此接口。', {exact: true}).waitFor();
    const saved = await page.evaluate(() => window.qa.calls.filter(call => ['PATCH', 'PUT'].includes(call.method)));
    assert.ok(saved.length); assert.ok(saved.every(call => call.body.webSearch === true && call.body.searchProtocol === 'qwen'));
    assert.equal(await page.evaluate(() => window.qa.active.model), 'qwen-research-edited');
    await page.screenshot({path: path.join(out, 'research-custom-settings.png'), fullPage: true});
  });
  await check('reader mode restores the enabled search controls without losing the research model change', async () => {
    await page.evaluate(() => window.qa.setMode('reader')); await ready();
    assert.equal(await settings.getByLabel('模型名称', {exact: true}).inputValue(), 'qwen-research-edited');
    assert.equal(await settings.locator('fieldset.ai-search-settings').count(), 1);
    assert.equal(await settings.getByLabel('需要资料时允许联网搜索', {exact: true}).isChecked(), true);
    assert.equal(await settings.getByRole('button', {name: '检测联网', exact: true}).isEnabled(), true);
    assert.match(await settings.getByLabel('接口能力检测结果', {exact: true}).innerText(), /联网搜索/);
    await settings.getByRole('button', {name: '检测联网', exact: true}).click(); await settings.getByText('QA_SEARCH_AVAILABLE', {exact: true}).waitFor();
    await page.screenshot({path: path.join(out, 'reader-search-preserved.png'), fullPage: true});
  });
  await check('generic search protocol selector remains available in reader and disappears in research without clearing its value', async () => {
    await settings.getByLabel('服务商', {exact: true}).selectOption('generic');
    assert.equal(await settings.getByLabel('联网协议', {exact: true}).inputValue(), 'qwen');
    assert.equal(await settings.getByLabel('需要资料时允许联网搜索', {exact: true}).isChecked(), true);
    await settings.getByRole('button', {name: '保存并使用', exact: true}).click(); await settings.getByText('已保存并启用，后续查询将使用此接口。', {exact: true}).waitFor();
    await page.evaluate(() => window.qa.setMode('research')); await ready(); await noResearchSearch(settings);
    await settings.getByLabel('图像理解模型', {exact: true}).fill('qa-generic-vision-edited');
    await settings.getByRole('button', {name: '保存并使用', exact: true}).click(); await settings.getByText('已保存并启用，后续查询将使用此接口。', {exact: true}).waitFor();
    const saved = await page.evaluate(() => window.qa.calls.filter(call => call.method === 'PUT').at(-1).body);
    assert.equal(saved.service, 'generic'); assert.equal(saved.visionModel, 'qa-generic-vision-edited'); assert.equal(saved.webSearch, true); assert.equal(saved.searchProtocol, 'qwen');
  });
  await check('omitting mode retains reader search behavior for existing book components', async () => {
    await page.evaluate(() => window.qa.setMode('default')); await ready();
    assert.equal(await settings.locator('fieldset.ai-search-settings').count(), 1);
    assert.equal(await settings.getByLabel('联网协议', {exact: true}).inputValue(), 'qwen');
    assert.equal(await settings.getByLabel('需要资料时允许联网搜索', {exact: true}).isChecked(), true);
  });
  await check('research platform view hides implementation details but connection and image checks remain usable', async () => {
    await page.evaluate(() => {window.qa.setMode('research'); window.qa.platform();}); await ready(); await noResearchSearch(settings);
    assert.equal(await settings.getByRole('button', {name: '测试连接', exact: true}).isEnabled(), true);
    assert.equal(await settings.getByRole('button', {name: '检测图像理解', exact: true}).isEnabled(), true);
    await settings.getByRole('button', {name: '检测图像理解', exact: true}).click(); await settings.getByText('QA_IMAGE_CHECK_AVAILABLE', {exact: true}).waitFor();
    const body = await page.evaluate(() => window.qa.calls.filter(call => call.method === 'POST').at(-1).body); assert.deepEqual(body, {source: 'platform', test: 'vision'});
    await page.screenshot({path: path.join(out, 'research-platform-settings.png'), fullPage: true});
  });
  await check('research never sends a search check and no browser errors or external calls occur', async () => {
    assert.deepEqual(errors, []); assert.deepEqual(remoteCalls, []);
    const checks = await page.evaluate(() => window.qa.calls.filter(call => call.body?.test === 'search')); assert.equal(checks.length, 1, 'Only the explicit reader test should request search.');
  });
  report = {status: 'passed', checks, errors, remoteCalls}; console.log(JSON.stringify(report, null, 2));
} catch (error) {report = {status: 'failed', error: error.stack, checks, errors, remoteCalls}; process.exitCode = 1; await page?.screenshot({path: path.join(out, 'failure.png'), fullPage: true}).catch(() => {}); console.error(error);}
finally {if (report) fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); await new Promise(resolve => server.close(resolve));}
