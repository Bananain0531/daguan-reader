// Isolated preview only. Audio output is muted; production playback still runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const origin='http://127.0.0.1:1439';
const source='/@fs/'+path.resolve(import.meta.dirname,'../..').replaceAll('\\','/');
const out=path.resolve(import.meta.dirname,'../test-results/assistant-audio');
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'msedge',executablePath:process.env.EDGE_EXECUTABLE,headless:true,args:['--mute-audio']}),checks=[],errors=[],external=[];
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const settled=page=>page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'));
async function context(mobile){const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1365,height:900},hasTouch:mobile,isMobile:mobile});await ctx.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});const page=await ctx.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));return {ctx,page};}
async function snap(page){return page.evaluate(async source=>(await import(source+'/lib/reading-audio.ts')).getReadingAudio().getSnapshot(),source);}
async function closeSettings(page){await button(page,'关闭阅读设置').click();await page.locator('.reading-settings-sheet').waitFor({state:'hidden'});}
async function selectScene(page, scene) {
  await page.getByRole('combobox', {name:'环境音场景'}).click();
  await page.locator('[role=option][data-choice='+scene+']').click();
}
async function openSettings(page,mobile,reader=false){if(mobile){await button(page,reader?'更多阅读操作':'设置').click();await button(page,'阅读设置').filter({visible:true}).click();}else await button(page,'阅读设置').click();await page.locator('.reading-audio').waitFor();await settled(page);}
try{
 for(const mobile of [false,true]){
  const {ctx,page}=await context(mobile);
  await page.goto(origin+'/?layout='+(mobile?'phone':'desktop')+'&design=4',{waitUntil:'domcontentloaded'});await page.locator('.reading-shelf-continue').waitFor();
  await openSettings(page,mobile);assert.equal((await snap(page)).playing,false);assert.equal(await page.getByLabel('环境音音量',{exact:true}).inputValue(),'25');
  await selectScene(page,'ocean');await page.getByLabel('环境音音量',{exact:true}).fill('32');
  await button(page,'播放环境音').click();await page.waitForFunction(()=>document.querySelector('.reading-audio-toggle')?.textContent.includes('暂停'));assert.equal((await snap(page)).playing,true);
  await closeSettings(page);assert.equal((await snap(page)).playing,true);
  if(mobile)await button(page,'书库').click();
  for(const modeLabel of ['中文阅读','科研阅读','英语阅读']){await page.locator('a').filter({hasText:modeLabel}).filter({visible:true}).click();await page.waitForURL(url=>modeLabel==='中文阅读'?url.pathname==='/chinese':modeLabel==='科研阅读'?url.pathname==='/research':url.pathname==='/');assert.equal((await snap(page)).playing,true);}
  await page.locator('.reading-shelf-continue').click();await openSettings(page,mobile,true);assert.equal((await snap(page)).playing,true);
  assert.equal(await page.getByRole('combobox',{name:'环境音场景'}).innerText(),'海风与潮汐');
  await page.route('**/audio/reading/fire.ogg',route=>route.fulfill({status:404,body:'missing test asset'}));await selectScene(page,'fire');await page.waitForFunction(async source=>!(await import(source+'/lib/reading-audio.ts')).getReadingAudio().getSnapshot().starting,source);assert.equal((await snap(page)).scene,'ocean');assert.equal((await snap(page)).playing,true);await page.getByRole('alert').filter({hasText:'未能切换环境音'}).waitFor();await page.unroute('**/audio/reading/fire.ogg');
  for(const scene of ['fire','summer','rain','birds','stream','wind','dawn','tent','meadow','ocean']){await selectScene(page,scene);await page.waitForFunction(async source=>!(await import(source+'/lib/reading-audio.ts')).getReadingAudio().getSnapshot().starting,source);assert.equal((await snap(page)).error,'');}
  assert.equal((await snap(page)).scene,'ocean');assert.equal((await snap(page)).playing,true);
  const audioSize=await page.evaluate(async source=>{const audio=(await import(source+'/lib/reading-audio.ts')).getReadingAudio(),buffer=audio.activeVoice.source.buffer;return {sampleRate:buffer.sampleRate,duration:buffer.duration,bytes:buffer.length*buffer.numberOfChannels*4};},source);assert.equal(audioSize.sampleRate,32000);assert.equal(audioSize.duration,180);assert(audioSize.bytes<=46080000);
  await button(page,'暂停环境音').click();assert.equal((await snap(page)).playing,false);
  await page.getByLabel('环境音音量',{exact:true}).fill('0');await button(page,'播放环境音').click();await page.waitForFunction(()=>document.querySelector('.reading-audio-toggle')?.textContent.includes('暂停'));await page.getByLabel('环境音音量',{exact:true}).fill('32');
  await page.locator('.reading-audio').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,(mobile?'phone':'desktop')+'-audio.png')});
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!document.body.innerText.includes('正在准备双文档预览'));await openSettings(page,mobile,true);
  assert.equal((await snap(page)).playing,false);assert.equal(await page.getByRole('combobox',{name:'环境音场景'}).innerText(),'海风与潮汐');assert.equal(await page.getByLabel('环境音音量',{exact:true}).inputValue(),'32');
  if(mobile){for(const viewport of [{width:320,height:568},{width:844,height:390}]){await page.setViewportSize(viewport);await page.locator('.reading-audio').scrollIntoViewIfNeeded();await page.getByLabel('环境音音量',{exact:true}).scrollIntoViewIfNeeded();const metrics=await page.locator('.reading-audio').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));assert(metrics.scroll<=metrics.width+1);assert(await button(page,'播放环境音').isVisible());await page.screenshot({path:path.join(out,'audio-'+viewport.width+'.png')});}await page.setViewportSize({width:390,height:844});}
  await closeSettings(page);checks.push((mobile?'Phone':'Desktop')+' audio: explicit play, close/reopen, enter reader, scene/volume, pause, refresh silence and saved preference');await ctx.close();
 }
 if(process.env.READING_AUDIO_ONLY!=='1')for(const mobile of [false,true])for(const mode of ['english','novel','research']){
  const {ctx,page}=await context(mobile);await page.goto(origin+'/?layout='+(mobile?'phone':'desktop')+'&design=4'+(mode==='english'?'':'&reader='+mode));
  if(mode==='english'){await page.locator('.reading-shelf-continue').click();await button(page,mobile?'打开 AI 助读':'打开阅读助手').click();await button(page,'内容梳理').click();}
  else if(mode==='novel'){if(!mobile){await page.locator('a[href="/chinese"]').filter({visible:true}).click();await page.locator('.reading-shelf-continue').click();}await button(page,mobile?'打开 AI 助读':'打开AI助手').click();await page.getByRole('tab',{name:'内容梳理',exact:true}).click();}
  else {await button(page,'AI 助读').click();await page.getByRole('tab',{name:'概览',exact:true}).click();assert.equal(await page.locator('.research-overview-outline').count(),0);}
  await settled(page);const nav=page.locator('.reader-assistant-nav').filter({visible:true});const metrics=await nav.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,items:Array.from(el.children).map(x=>({height:x.getBoundingClientRect().height,bottom:getComputedStyle(x).borderBottomWidth}))}));assert(metrics.scroll<=metrics.width+1);assert(metrics.items.every(x=>x.height>=(mobile?44:40)));
  if(mode!=='research'){const choices=page.locator('.summary-mode-choices button');for(let i=0;i<4;i++){await choices.nth(i).click();assert.equal(await choices.nth(i).getAttribute('aria-pressed'),'true');}await choices.first().click();}
  else {await page.getByRole('tab',{name:'选文',exact:true}).click();assert(await button(page,'查看论文概览').isVisible());await button(page,'查看论文概览').click();assert.equal(await page.getByRole('tab',{name:'概览',exact:true}).getAttribute('aria-selected'),'true');}
  await settled(page);await page.screenshot({path:path.join(out,(mobile?'phone':'desktop')+'-'+mode+'.png')});
  if(mobile){await page.setViewportSize({width:320,height:568});await settled(page);const width=await nav.evaluate(el=>({client:el.clientWidth,scroll:el.scrollWidth}));assert(width.scroll<=width.client+1);await page.screenshot({path:path.join(out,'narrow-'+mode+'.png')});}
  checks.push((mobile?'Phone':'Desktop')+' '+mode+' assistant navigation and actions');await ctx.close();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(JSON.stringify({checks,errors,external},null,2));
}finally{await browser.close();}
