import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const app=path.resolve(import.meta.dirname,'..'),out=path.join(app,'test-results/preprocess-diagnostics');fs.mkdirSync(out,{recursive:true});
const main=`import React from 'react';import {createRoot} from 'react-dom/client';import Details from '@reader/components/preprocess-task-details';import {localSet} from '@reader/lib/local-data/database';import '@reader/components/local-data-manager.css';import '@reader/app/globals.css';import './native.css';import './reader-skin.css';
const task={revision:'fixture',spec:'scenes-v1',updatedAt:1,input:12000,output:2400,usageEstimated:true,timings:{activeWallMs:368000,requestMs:172000,completedAt:1},lastFailure:{code:'timeout',status:504,providerOutcome:'unknown',elapsedMs:300031}};
const book={id:'fixture',chapters:[{title:'目录与扉页',paragraphs:['PRIVATE_SOURCE_MUST_NOT_DISPLAY']},{title:'第三章',paragraphs:[]}]},prepared={revision:'fixture',batches:[{id:'b1',chapter:0},{id:'b2',chapter:1}]};
await localSet('diagnostics-fixture','preprocess:batch:fixture:scenes-v1:b1',{revision:'fixture',status:'failed',attempts:6,issues:[{code:'empty-scenes',message:'PRIVATE_ERROR_MUST_NOT_DISPLAY'}]});
await localSet('diagnostics-fixture','preprocess:batch:fixture:scenes-v1:b2',{revision:'fixture',status:'partial',attempts:3,issues:[{code:'invalid-quote',message:'PRIVATE_QUOTE_MUST_NOT_DISPLAY'}]});
createRoot(document.getElementById('root')).render(<main style={{padding:24,width:'min(100%,620px)',boxSizing:'border-box',margin:'40px auto'}}><section className="local-data-section"><div className="local-preprocess-status"><strong>AI 预处理 · 已处理 42/42 批 · 待补 2 批</strong><Details task={task} owner="diagnostics-fixture" book={book} prepared={prepared}/></div></section></main>);`;
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(out,'vite-cache'),plugins:[{name:'synthetic-diagnostic-view',enforce:'pre',transform(code,id){if(id.replaceAll('\\','/').split('?')[0].endsWith('/src/main.tsx'))return main;}}],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;const errors=[],external=[];
try{await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
const {chromium}=await (process.env.PLAYWRIGHT_MODULE
 ? import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_MODULE)).href)
 : import('playwright')).catch(()=>{throw new Error('请安装本地 Playwright，或设置 PLAYWRIGHT_MODULE 为现有 Playwright 模块入口的绝对路径。');});
browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:1000,height:700},reducedMotion:'reduce'});
await page.route('**/*',route=>{const url=route.request().url();if(url.includes('/__reader_agent/')||/^https?:/.test(url)&&!url.startsWith(origin+'/')){external.push(url);return route.abort();}return route.continue();});page.on('pageerror',error=>errors.push(error.message));
await page.goto(origin);const summary=page.locator('summary');await summary.waitFor();assert.equal(await page.locator('details').getAttribute('open'),null);await summary.focus();await page.keyboard.press('Enter');
await page.getByText('实际处理用时：6 分 8 秒',{exact:true}).waitFor();await page.getByText('已完成请求累计：2 分 52 秒',{exact:true}).waitFor();await page.getByText('诊断：timeout · HTTP 504',{exact:true}).waitFor();await page.getByText('第 1 批 · 目录与扉页',{exact:true}).waitFor();await page.getByText('empty-scenes · 未返回可核对的场景记录。',{exact:true}).waitFor();assert(!await page.locator('body').innerText().then(text=>text.includes('PRIVATE_')));await page.screenshot({path:path.join(out,'desktop.png')});
await page.setViewportSize({width:390,height:700});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(out,'mobile.png')});await summary.click();assert.equal(await page.locator('details').getAttribute('open'),null);
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(JSON.stringify({passed:true,viewports:[1000,390],keyboardToggle:true,externalRequests:0,realModelCalls:0}));
}finally{await browser?.close();await server.close();}
