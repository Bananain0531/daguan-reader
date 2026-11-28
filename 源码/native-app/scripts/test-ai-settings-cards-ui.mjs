// Isolated settings UI: every account, key and model response below is synthetic.
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const root=path.resolve(import.meta.dirname,'..');
const out=path.resolve(root,'../../.impeccable/review/ai-settings-cards-20261127');
await mkdir(out,{recursive:true});
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
const server=await createServer({root,configFile:path.join(root,'vite.config.ts'),cacheDir:path.join(root,'test-results/vite-ai-settings-'+process.pid),server:{host:'127.0.0.1',port:0,hmr:false},plugins:[{name:'settings-fixture',configureServer(server){server.middlewares.use('/settings-fixture',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/ai-settings-cards.tsx"></script></body></html>');});}}]});
let browser,page;
const errors=[],external=[],checks=[];
const mark=name=>{checks.push(name);console.log('PASS '+name);};
try {
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1360,height:860}});
  await context.addInitScript(()=>{
    window.__auth={codex:true,kimi:false};window.__keys={};window.__keyWrites=[];window.__requests=[];window.__keyAvailable=true;
    const connection={id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:'gpt-fixture-a',vision:true,jsonMode:false,reasoningEffort:'medium'};
    if(!localStorage.getItem('daguan:device-ai-connections:v2'))localStorage.setItem('daguan:device-ai-connections:v2',JSON.stringify({active:'codex',connections:[connection]}));
  });
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.origin);return route.abort();}
    if(url.pathname.endsWith('/src/provider-ipc.ts'))return route.fulfill({contentType:'application/javascript',body:
      "export const supportsProviderKeyStorage=()=>window.__keyAvailable;"+
      "export const supportsAgentConnections=()=>true;"+
      "export const providerKeyStatus=async(profile='deepseek')=>!!window.__keys[profile];"+
      "export const providerKeySave=async(key,profile)=>{window.__keyWrites.push(profile);if(key!=='synthetic-ui-key')throw 'invalid-key';window.__keys[profile]=true;};"+
      "export const providerKeyRemove=async(profile)=>{window.__keys[profile]=false;};"+
      "export const providerBalance=async()=>({isAvailable:true,balanceInfos:[]});"+
      "export const providerAgentStatus=async(kind)=>({installed:true,authenticated:!!window.__auth[kind],models:window.__auth[kind]?[{id:'gpt-fixture-a',name:'GPT-6.2-Sol',vision:true,efforts:['low','medium','high']},{id:'gpt-fixture-b',name:'GPT-6.2-Astra',vision:true,efforts:['low','medium','high','xhigh']}]:[]});"+
      "export const providerAgentLogin=async(kind,id,emit)=>{window.__login={kind,id,emit};emit({type:'link',url:'https://auth.openai.com/synthetic',code:null});};"+
      "export const providerAgentLogout=async(kind)=>{window.__auth[kind]=false;};"+
      "export const providerAgentOpenUrl=async(kind,url)=>{window.__opened={kind,url};};"+
      "export const cancelProviderRequest=async(id)=>{if(window.__login?.id===id){window.__login.emit({type:'finished',error:'cancelled'});window.__login=null;}else{window.__cancelled=(window.__cancelled||0)+1;window.__pending?.({type:'finished',error:'cancelled'});window.__pending=null;}};"+
      "export const startProviderRequest=async(id,body,emit)=>{window.__requests.push({model:body.model,prompt:body.prompt,connection:body.connection});if(body.prompt!==JSON.stringify({test:'connection'}))throw Error('Only synthetic connection tests permitted');emit({type:'started'});if(window.__validationMode==='error'){emit({type:'finished',error:'invalid-key'});return;}if(window.__validationMode==='hold'){window.__pending=emit;return;}emit({type:'headers',status:200,contentType:'application/json',retryAfter:null,requestId:id});emit({type:'chunk',bytes:[...new TextEncoder().encode(JSON.stringify({model:body.model,choices:[{finish_reason:'stop',message:{content:'{\\\"ok\\\":true}'}}],usage:{prompt_tokens:7,completion_tokens:3}}))]});emit({type:'finished',error:null});};"
    });
    return route.continue();
  });
  page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>{errors.push(error.message);console.error('PAGE ERROR',error.message);});
  await page.goto(origin+'/settings-fixture');
  const dialog=page.getByRole('dialog',{name:'AI 设置',exact:true});
  const button=name=>dialog.getByRole('button',{name,exact:true});
  const selectConnection=async name=>{await page.locator('.ai-provider-card[data-deck-front=true]').click();await button(name+'连接').click();};
  const choose=async(label,name)=>{await dialog.getByRole('combobox',{name:label,exact:true}).click();await page.getByRole('option',{name,exact:true}).click();};
  const front=()=>page.locator('.ai-provider-card[data-deck-front=true]').getAttribute('data-provider-choice');
  const wheel=delta=>page.locator('.ai-provider-deck').evaluate((el,delta)=>{const e=new WheelEvent('wheel',{deltaY:delta,bubbles:true,cancelable:true});el.dispatchEvent(e);return e.defaultPrevented;},delta);
  const motion=[];
  async function captureMotion(name,reduced){
    await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
    for(const phase of ['expand','collapse','cycle']){
      const folder=path.join(out,phase==='expand'?name:name+'-'+phase);await mkdir(folder,{recursive:true});
      const deck=page.locator('.ai-provider-deck'),box=await deck.boundingBox();
      const clip={x:box.x-4,y:box.y-4,width:box.width+8,height:274};
      await page.mouse.move(800,500);await page.screenshot({path:path.join(folder,'before.png'),clip,animations:'disabled'});
      if(phase==='cycle')await page.locator('.ai-provider-card[data-deck-front=true]').press('ArrowDown');
      else await page.locator('.ai-provider-card[data-deck-front=true]').click();
      const started=Date.now(),frames=[];
      for(const time of [0,60,140,260,360]){
        const wait=time-(Date.now()-started);if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
        const rects=await page.locator('.ai-provider-card').evaluateAll(elements=>elements.map(el=>({id:el.dataset.providerChoice,top:el.getBoundingClientRect().top,height:el.getBoundingClientRect().height,transition:getComputedStyle(el).transitionDuration})));
        const file=`frame-${time}.png`;await page.screenshot({path:path.join(folder,file),clip});frames.push({time,elapsed:Date.now()-started,file,rects});
      }
      if(reduced)assert.ok(frames.every(f=>f.rects.every(r=>r.transition.split(',').every(t=>parseFloat(t)<=.001))),JSON.stringify(frames));
      assert.equal(await deck.getAttribute('data-expanded'),phase==='expand'?'true':'false');
      motion.push({name,phase,reduced,frames});
      await writeFile(path.join(folder,'frames.json'),JSON.stringify({name,phase,reduced,frames},null,2));
    }
    await page.locator('.ai-provider-card[data-deck-front=true]').press('ArrowUp');await button('退出登录').waitFor();
  }
  await button('退出登录').waitFor();
  assert.equal(await dialog.getByRole('button',{name:'ChatGPT连接',exact:true}).count(),1);
  assert.equal(await page.locator('.ai-provider-card').count(),3);
  await page.locator('.ai-provider-card[data-deck-front=true]').click();
  assert.equal(await button('API Key连接').count(),1);assert.equal(await button('Kimi Code连接').count(),1);
  await button('ChatGPT连接').click();
  assert.equal(await dialog.getByLabel('翻译模型',{exact:true}).count(),1);
  assert.equal(await dialog.getByLabel('翻译推理强度',{exact:true}).count(),1);
  assert.equal(await dialog.getByText('问答',{exact:true}).count(),0);
  const layout=await page.locator('.ai-translation-row').evaluate(el=>{
    const a=el.querySelector('.ai-translation-model').getBoundingClientRect(),b=el.querySelector('.ai-translation-effort').getBoundingClientRect();
    return {top:Math.abs(a.top-b.top),height:Math.abs(a.height-b.height),overflow:el.scrollWidth>el.clientWidth+1};
  });
  assert.deepEqual(layout,{top:0,height:0,overflow:false});
  await page.waitForFunction(()=>!document.querySelector('.ai-settings-actions button:last-child').disabled);
  await page.screenshot({path:path.join(out,'desktop-chatgpt-light.png'),animations:'disabled'});
  mark('Three stacked connections and one aligned global translation row');
  await captureMotion('motion-normal',false);await captureMotion('motion-reduced',true);await page.emulateMedia({reducedMotion:'no-preference'});
  mark('Normal and reduced-motion expansion captured at multiple frames');
  const burst=await page.locator('.ai-provider-deck').evaluate(async el=>{const values=[],send=delta=>el.dispatchEvent(new WheelEvent('wheel',{deltaY:delta,bubbles:true,cancelable:true}));const intercepted=!send(18);const before=document.querySelector('[data-deck-front=true]').dataset.providerChoice;send(50);for(let i=0;i<8;i++){await new Promise(resolve=>setTimeout(resolve,70));send(120);values.push(document.querySelector('[data-deck-front=true]').dataset.providerChoice);}return {intercepted,before,values};});assert.equal(burst.intercepted,true);assert.equal(burst.before,'codex');assert.ok(burst.values.every(value=>value==='api'),JSON.stringify(burst));
  await new Promise(resolve=>setTimeout(resolve,500));await wheel(90);await page.waitForFunction(()=>document.querySelector('[data-deck-front=true]').dataset.providerChoice==='kimi');
  await page.locator('.ai-provider-card[data-deck-front=true]').click();await wheel(120);assert.equal(await front(),'kimi');
  await button('Kimi Code连接').press('ArrowUp');await button('API Key连接').press('Enter');assert.equal(await front(),'api');
  await page.locator('.ai-provider-card[data-deck-front=true]').click();await button('API Key连接').press('Escape');assert.equal(await page.locator('.ai-provider-deck').getAttribute('data-expanded'),'false');assert.equal(await dialog.isVisible(),true);
  await selectConnection('ChatGPT');await button('退出登录').waitFor();
  mark('Wheel threshold, momentum lock, expanded scrolling and keyboard Escape/Enter');
  assert.equal(await dialog.locator('select:not([aria-hidden=true])').count(),0);
  await selectConnection('API Key');await dialog.getByLabel('API Key',{exact:true}).fill('synthetic-ui-key');
  await selectConnection('ChatGPT');await selectConnection('API Key');assert.equal(await dialog.getByLabel('API Key',{exact:true}).inputValue(),'synthetic-ui-key');
  await choose('API 服务商','豆包 · 火山方舟');await dialog.getByLabel('接口地址').fill('https://example.test/v1/chat/completions');await dialog.getByLabel('翻译模型 ID').fill('draft-model');await dialog.getByLabel('API Key',{exact:true}).fill('synthetic-api-draft');
  const keyWritesBefore=await page.evaluate(()=>window.__keyWrites.length);
  await dialog.getByLabel('翻译模型 ID').fill('bad model');await button('保存设置').click();await dialog.getByText('模型 ID 格式不正确，请选择可用模型或重新填写。',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__keyWrites.length),keyWritesBefore);await dialog.getByLabel('翻译模型 ID').fill('draft-model');
  await selectConnection('Kimi Code');await selectConnection('API Key');assert.equal(await dialog.getByLabel('翻译模型 ID').inputValue(),'draft-model');assert.equal(await dialog.getByLabel('API Key',{exact:true}).inputValue(),'synthetic-api-draft');
  await choose('API 服务商','DeepSeek');assert.equal(await dialog.getByLabel('API Key',{exact:true}).inputValue(),'synthetic-ui-key');
  assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('synthetic-api-draft')),false);
  await dialog.getByLabel('API Key',{exact:true}).fill('');await selectConnection('ChatGPT');
  mark('Unsaved API profile, endpoint, model and secret drafts survive every connection switch without storage');

  await choose('翻译模型','GPT-6.2-Astra');
  await choose('翻译推理强度','更高');
  assert.equal(await button('验证连接').isDisabled(),true);
  await button('保存设置').click();await dialog.getByText('翻译设置已保存。',{exact:true}).waitFor();
  const scopes=await page.evaluate(async()=>{
    const module=await import('/@fs/E:/Transight-无服务器版/源码/lib/local-assist/connections.ts');
    return Object.fromEntries(['translation','english-chat','chinese-chat','research-chat'].map(scope=>[scope,module.activeConnection(scope)]));
  });
  assert.equal(scopes.translation.model,'gpt-fixture-b');assert.equal(scopes.translation.reasoningEffort,'xhigh');
  for(const scope of ['english-chat','chinese-chat','research-chat'])assert.equal(scopes[scope].model,'gpt-fixture-a');
  mark('Saving translation model and effort preserves all three chat selections');
  await button('验证连接').click();await dialog.getByText('连接验证成功。',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.__requests.at(-1).model),'gpt-fixture-b');
  assert.equal(await page.evaluate(()=>window.__requests.at(-1).connection.reasoningEffort),'xhigh');
  mark('Validation uses the saved global translation model');

  await page.evaluate(()=>{window.__validationMode='hold';});
  await button('验证连接').click();await button('取消验证').waitFor();assert.equal(await page.locator('.ai-provider-card[data-deck-front=true]').isDisabled(),true);
  await page.waitForFunction(()=>!!window.__pending);
  assert.equal(await button('保存设置').isDisabled(),true);
  await button('取消验证').click();await dialog.getByText('已取消验证。',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.__cancelled),1);
  await page.evaluate(()=>{window.__validationMode='error';});
  await button('验证连接').click();await dialog.getByRole('alert').waitFor();
  assert.match(await dialog.getByRole('alert').innerText(),/Key/);
  assert.equal(await button('验证连接').isEnabled(),true);
  await page.evaluate(()=>{window.__validationMode='success';});
  mark('Validation loading, cancellation, failure and retry remain operational');

  await page.evaluate(()=>{window.__validationMode='hold';});
  await button('验证连接').click();await page.waitForFunction(()=>!!window.__pending);
  await button('关闭 AI 设置').click();await dialog.waitFor({state:'hidden'});
  await page.waitForFunction(()=>window.__cancelled===2&&!window.__pending);
  await page.evaluate(()=>{window.__validationMode='success';});
  await page.getByRole('button',{name:'打开 AI 设置',exact:true}).click();await button('退出登录').waitFor();
  assert.equal(await button('验证连接').isEnabled(),true);
  mark('Closing settings cancels an in-flight validation and reopening restores controls');

  await button('退出登录').click();await button('登录 ChatGPT').waitFor();
  await button('登录 ChatGPT').click();await button('打开登录页面').waitFor();
  await button('取消登录').click();await dialog.getByText('已取消登录。',{exact:true}).waitFor();
  await button('登录 ChatGPT').click();
  await page.evaluate(()=>{window.__auth.codex=true;window.__login.emit({type:'finished',error:null});});
  await button('退出登录').waitFor();
  mark('Login cancellation and successful reauthentication');

  await selectConnection('API Key');await dialog.getByLabel('API Key',{exact:true}).waitFor();
  assert.equal(await button('验证连接').isDisabled(),true);
  await dialog.getByLabel('API Key',{exact:true}).fill('synthetic-ui-key');
  assert.equal(await button('验证连接').isDisabled(),true);
  await button('保存设置').click();await dialog.getByText('翻译设置已保存。',{exact:true}).waitFor();
  assert.equal(await dialog.getByLabel('API Key',{exact:true}).inputValue(),'');
  assert.match(await dialog.getByLabel('API Key',{exact:true}).getAttribute('placeholder'),/留空/);
  assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('synthetic-ui-key')),false);
  await button('验证连接').click();await dialog.getByText('连接验证成功。',{exact:true}).waitFor();
  await page.screenshot({path:path.join(out,'desktop-api-light.png'),animations:'disabled'});
  await button('移除 Key').click();await dialog.getByText('已移除 Key。',{exact:true}).waitFor();
  assert.equal(await button('验证连接').isDisabled(),true);
  mark('API Key save/remove/validate and no key in web storage');

  await page.setViewportSize({width:375,height:812});
  await page.evaluate(()=>{document.documentElement.dataset.appTheme='dark';document.documentElement.dataset.readerTheme='night';document.documentElement.style.colorScheme='dark';});
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.ai-provider-card[data-deck-front=true]')).backgroundColor.match(/[\d.]+/g).slice(0,3).every(value=>Number(value)<100));
  await page.screenshot({path:path.join(out,'phone-api-dark.png'),animations:'disabled'});
  assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
  assert.equal(await page.locator('.ai-translation-row').evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
  await page.setViewportSize({width:320,height:568});
  await page.screenshot({path:path.join(out,'small-api-dark.png'),animations:'disabled'});
  await dialog.getByRole('combobox',{name:'API 服务商',exact:true}).click();await page.getByRole('option',{name:'DeepSeek',exact:true}).waitFor();
  const menu=await page.locator('.ai-settings-select-menu').boundingBox();assert.ok(menu.x>=0&&menu.x+menu.width<=320);await page.screenshot({path:path.join(out,'small-api-menu-dark.png'),animations:'disabled'});await page.getByRole('option',{name:'DeepSeek',exact:true}).click();assert.match(await dialog.getByRole('combobox',{name:'翻译模型',exact:true}).innerText(),/deepseek-flash/);
  await page.locator('.ai-provider-card[data-deck-front=true]').click();await page.locator('.ai-provider-card[data-deck-front=true]').hover();const beforeScroll=await page.locator('.ai-connection-body').evaluate(el=>el.scrollTop);await page.mouse.wheel(0,240);await new Promise(resolve=>setTimeout(resolve,150));assert.equal(await front(),'api');assert.ok(await page.locator('.ai-connection-body').evaluate((el,before)=>el.scrollTop>before,beforeScroll));await button('API Key连接').click();
  assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
  await button('验证连接').scrollIntoViewIfNeeded();
  assert.equal(await button('验证连接').isVisible(),true);
  mark('Dark and 375/320 px layouts preserve controls without horizontal overflow');

  await page.evaluate(()=>{window.__keyAvailable=false;});
  await selectConnection('ChatGPT');await button('退出登录').waitFor();
  await selectConnection('API Key');await dialog.getByText('此环境暂不支持保存 API Key，请使用 Windows 版。',{exact:true}).waitFor();
  assert.equal(await dialog.getByLabel('API Key',{exact:true}).isDisabled(),true);
  assert.equal(await button('验证连接').isDisabled(),true);
  mark('Unsupported environment never exposes a usable but nonfunctional Key form');

  await page.evaluate(async()=>{
    const module=await import('/@fs/E:/Transight-无服务器版/源码/lib/local-assist/connections.ts');
    module.saveConnection({...module.connectionPresets.find(c=>c.id==='kimi'),model:'kimi-legacy',reasoningEffort:'high'},'english-chat');
  });
  await page.reload();await dialog.waitFor();
  await selectConnection('Kimi Code');await button('登录 Kimi Code').waitFor();
  const legacyKimi=await page.evaluate(async()=>{const module=await import('/@fs/E:/Transight-无服务器版/源码/lib/local-assist/connections.ts');return module.activeConnection('english-chat');});
  assert.equal(legacyKimi.id,'kimi');assert.equal(legacyKimi.model,'kimi-legacy');assert.equal(legacyKimi.reasoningEffort,'high');
  mark('Existing Kimi account and independent remembered model remain accessible');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await writeFile(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,errors,external,synthetic:true,motion},null,2));
} catch(error) {
  if(page){console.error(await page.locator('body').innerText());await page.screenshot({path:path.join(out,'failure.png')});}
  throw error;
} finally {await browser?.close();await server.close();}
