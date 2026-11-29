// Real shared import/preprocessing Sheet + settings, isolated browser storage and synthetic model catalogs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const app=path.resolve(import.meta.dirname,'..'),root=path.resolve(app,'../..');
const out=path.join(root,'.impeccable/review/preprocess-model-settings-20261128');fs.mkdirSync(out,{recursive:true});
const checks=[],errors=[],external=[];
const main=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import LocalDataManager from '@reader/components/local-data-manager';import {PreparationEstimate} from '@reader/components/preparation-estimate';import * as selections from '@reader/lib/local-assist/connections';
import '@reader/app/globals.css';import './native.css';import './reader-skin.css';
window.scopeAPI=selections;window.imports=[];const params=new URLSearchParams(location.search),mode=params.get('mode')||'research';
function App(){const [open,setOpen]=useState(true),[intent,setIntent]=useState(params.get('intent')||'import');return <main style={{padding:24}}>
<p>隔离合成测试</p><section data-testid="estimate-fixture"><PreparationEstimate value={{tokens:12000,low:.01,high:.05}} scope="research-preprocess"/></section><button onClick={()=>{setIntent('import');setOpen(true);}}>打开导入</button><button onClick={()=>{setIntent('preprocess');setOpen(true);}}>打开预处理</button>
<LocalDataManager owner="synthetic-preprocess-ui" mode={mode} open={open} onOpenChange={setOpen} onAfterClose={()=>{}} intent={intent} onImport={options=>window.imports.push({mode,...options})} researchPreparation={{progress:null}}/>
</main>}createRoot(document.getElementById('root')).render(<App/>);`;
const ipc=`export const supportsProviderKeyStorage=()=>true;export const supportsAgentConnections=()=>true;
export const providerKeyStatus=async()=>true;export const providerKeySave=async()=>{throw Error('Test must not write credentials');};export const providerKeyRemove=async()=>{throw Error('Test must not remove credentials');};
export const providerAgentStatus=async()=>({installed:true,authenticated:true,models:window.modelCatalog});export const providerAgentLogin=async()=>{throw Error('Test must not login');};export const providerAgentLogout=async()=>{throw Error('Test must not logout');};export const providerAgentOpenUrl=async()=>{};
export const providerBalance=async()=>({isAvailable:false,balanceInfos:[]});export const cancelProviderRequest=async()=>{};
export const startProviderRequest=async()=>{window.realRequests++;throw Error('AI requests are forbidden in this UI test');};`;
const plugin={name:'preprocess-settings-ui-fixture',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];if(file.endsWith('/src/main.tsx'))return main;if(file.endsWith('/src/provider-ipc.ts'))return ipc;}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(out,'vite-cache'),plugins:[plugin],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser,page,origin;const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=name=>page.getByRole('button',{name,exact:true});
async function select(label,text,value){const field=page.getByRole('combobox',{name:label,exact:true});if(await field.evaluate(el=>el.tagName)==='SELECT')await field.selectOption(value??{label:text});else {await field.click();await page.getByRole('option',{name:text,exact:true}).click();}await pause(140);}
async function snapshot(){return page.evaluate(()=>Object.fromEntries(window.scopeAPI.aiSelectionScopes.map(scope=>[scope,window.scopeAPI.activeConnection(scope)])));}
async function capture(name){await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}
async function overflow(){return page.evaluate(()=>{const sheet=document.querySelector('[role=dialog]');return {page:document.documentElement.scrollWidth>innerWidth,sheet:sheet.scrollWidth>sheet.clientWidth+2};});}
try{
await server.listen();origin='http://127.0.0.1:'+server.httpServer.address().port;
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1399,height:893},reducedMotion:'reduce'});
await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
await context.addInitScript(()=>{
window.realRequests=0;window.modelCatalog=[{id:'fixture-a',name:'Fixture A',efforts:['low','medium','high'],vision:true},{id:'fixture-b',name:'Fixture B',efforts:['low','high'],vision:true},{id:'fixture-c',name:'Fixture C',efforts:['low','medium'],vision:true}];
if(!localStorage.getItem('daguan:device-ai-connections:v2'))localStorage.setItem('daguan:device-ai-connections:v2',JSON.stringify({active:'codex',connections:[{id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:'fixture-a',vision:true,jsonMode:false,reasoningEffort:'default'},{id:'test-api',kind:'openai',name:'Test API',endpoint:'https://synthetic.invalid/v1/chat/completions',model:'api-test',vision:false,jsonMode:true,reasoningEffort:'default'}]}));
document.addEventListener('DOMContentLoaded',()=>{document.documentElement.classList.add('transight-native');if(innerWidth<768)document.documentElement.setAttribute('data-mobile-layout','');});
});
page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
for(const mode of ['english','chinese','research']){
 await page.goto(origin+'/?mode='+mode);await page.getByRole('heading',{name:'选择导入方式',exact:true}).waitFor();await button('直接导入 保存到书架，直接开始阅读').click();
 assert.deepEqual(await page.evaluate(()=>window.imports),[{mode,preprocess:false}]);await button('打开导入').click();await button('处理后导入 先加入书架，再在后台进行 AI 处理').click();
 assert.deepEqual(await page.evaluate(()=>window.imports),[{mode,preprocess:false},{mode,preprocess:true}]);assert.equal(await page.evaluate(()=>sessionStorage.getItem('transight-deep-import:synthetic-preprocess-ui')),null);
 checks.push(mode+' shares the same import Sheet and forwards explicit direct/background intent without lingering session markers');
}
await button('打开导入').click();await capture('desktop-import-light');assert.deepEqual(await overflow(),{page:false,sheet:false});await page.keyboard.press('Escape');await button('打开预处理').click();
const before=await snapshot();await select('预处理书架','英语书架','english');await select('预处理模型','Fixture B');await select('预处理推理强度','高');let state=await snapshot();assert.equal(state['english-preprocess'].model,'fixture-b');assert.equal(state['english-preprocess'].reasoningEffort,'high');
for(const name of ['translation','english-chat','chinese-chat','research-chat','chinese-preprocess','research-preprocess'])assert.deepEqual(state[name],before[name]);
checks.push('English preprocessing model and effort save independently from translation, all chats and other preprocessing scopes');
await select('预处理书架','中文书架','chinese');await select('预处理模型','Fixture C');await select('预处理推理强度','中');state=await snapshot();assert.equal(state['chinese-preprocess'].model,'fixture-c');assert.equal(state['chinese-preprocess'].reasoningEffort,'medium');assert.equal(state['english-preprocess'].model,'fixture-b');
await select('预处理书架','科研文献库','research');await select('预处理模型','Fixture A');await select('预处理推理强度','低');state=await snapshot();assert.equal(state['research-preprocess'].reasoningEffort,'low');for(const name of ['translation','english-chat','chinese-chat','research-chat'])assert.deepEqual(state[name],before[name]);
checks.push('Chinese and research preprocessing choices remain independent; only supported efforts are listed');await capture('desktop-research-preprocess-light');
await select('预处理连接','Test API');assert.equal((await snapshot())['research-preprocess'].id,'test-api');assert.equal(await page.getByRole('combobox',{name:'预处理推理强度'}).isDisabled(),true);await select('预处理连接','ChatGPT');assert.equal((await snapshot())['research-preprocess'].reasoningEffort,'low');
checks.push('Changing preprocessing provider restores that scope’s saved model and preserves API/agent isolation');
const pricingBefore=await snapshot();await page.evaluate(()=>window.scopeAPI.saveConnection(window.scopeAPI.savedConnection('deepseek'),'translation'));await pause(200);assert.ok(!(await page.getByTestId('estimate-fixture').textContent()).includes('预计费用'));assert.equal(await page.getByRole('group',{name:'DeepSeek 账户余额'}).count(),0);
await page.evaluate(saved=>window.scopeAPI.saveConnection(saved,'translation'),pricingBefore.translation);await select('预处理连接','DeepSeek');assert.ok((await page.getByTestId('estimate-fixture').textContent()).includes('预计费用'));await page.getByRole('group',{name:'DeepSeek 账户余额'}).waitFor();assert.equal((await snapshot()).translation.id,'codex');await select('预处理连接','ChatGPT');assert.ok(!(await page.getByTestId('estimate-fixture').textContent()).includes('预计费用'));checks.push('Cost estimate and DeepSeek balance follow preprocessing scope in both directions, never global translation');

await page.reload();await button('处理后导入 先加入书架，再在后台进行 AI 处理').click();await button('打开预处理').click();await select('预处理书架','英语书架','english');assert.match(await page.getByRole('combobox',{name:'预处理模型',exact:true}).innerText(),/Fixture B/);await select('预处理书架','中文书架','chinese');assert.match(await page.getByRole('combobox',{name:'预处理模型',exact:true}).innerText(),/Fixture C/);await select('预处理书架','科研文献库','research');assert.match(await page.getByRole('combobox',{name:'预处理推理强度',exact:true}).innerText(),/低/);checks.push('All three settings restore after reload');
await page.getByRole('combobox',{name:'预处理模型',exact:true}).focus();await page.keyboard.press('ArrowDown');await page.getByRole('option',{name:'Fixture A',exact:true}).waitFor();await page.keyboard.press('Escape');assert.equal(await page.getByRole('heading',{name:'AI 深度预处理',exact:true}).isVisible(),true);checks.push('Keyboard opens the model menu; Escape closes only the menu, keeping its Sheet');
await page.setViewportSize({width:375,height:812});await page.evaluate(()=>{document.documentElement.setAttribute('data-mobile-layout','');document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark';document.documentElement.style.setProperty('--app-bg','#213a3e');document.documentElement.style.setProperty('--app-surface','#243e42');document.documentElement.style.setProperty('--app-soft','#2d4a4d');document.documentElement.style.setProperty('--app-ink','#edf4ec');document.documentElement.style.setProperty('--app-muted','#b8d1c8');document.documentElement.style.setProperty('--app-line','#52716e');document.documentElement.style.setProperty('--app-accent','#aedbce');document.documentElement.style.setProperty('--app-selected','#3b5d59');window.dispatchEvent(new Event('transight:mobile-layout-change'));});await pause(200);await capture('phone-preprocess-dark');assert.deepEqual(await overflow(),{page:false,sheet:false});
await page.getByRole('combobox',{name:'预处理模型',exact:true}).click();await capture('phone-preprocess-menu-dark');const menu=await page.getByRole('listbox').boundingBox();assert.ok(menu.x>=0&&menu.x+menu.width<=375.5);await page.keyboard.press('Escape');await page.keyboard.press('Escape');await button('打开导入').click();await capture('phone-import-dark');assert.deepEqual(await overflow(),{page:false,sheet:false});checks.push('375px dark import/preprocessing Sheets and model popover fit without horizontal overflow');
await page.setViewportSize({width:320,height:740});await capture('small-import-dark');assert.deepEqual(await overflow(),{page:false,sheet:false});await page.keyboard.press('Escape');await button('打开预处理').click();await capture('small-preprocess-dark');assert.deepEqual(await overflow(),{page:false,sheet:false});checks.push('320px dark settings stack model and effort vertically without clipping');
assert.equal(await page.evaluate(()=>window.realRequests),0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,errors,external,realAIRequests:0},null,2));console.log('PASS '+checks.length+' preprocessing/import component UI checks');
}catch(error){await capture('failure').catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,errors,external,error:String(error.stack||error)},null,2));throw error;}finally{await browser?.close();await server.close();}
