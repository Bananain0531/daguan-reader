// Synthetic preview only; all AI functions below are replaced with local capture stubs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const origin='http://127.0.0.1:1439';
const out=path.resolve(import.meta.dirname,'../test-results/question-source');fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.EDGE_EXECUTABLE,channel:'msedge',headless:true});
const checks=[],errors=[],external=[];
async function inspectChatLayout(page) {
 const source=page.locator('.question-source:visible'),history=page.locator('.reader-chat-history:visible');
 const compose=page.locator('form:visible').filter({has:page.locator('#plot-question,#zh-content-question,#research-question')});
 await source.evaluate(el=>Promise.all(el.closest('.reader-assistant').getAnimations({subtree:false}).map(a=>a.finished)));
 const [quoteBox,log,form]=await Promise.all([source.boundingBox(),history.boundingBox(),compose.boundingBox()]);
 assert.ok(quoteBox&&log&&form,'quote, history and composer are all visible');
 assert.ok(quoteBox.y+quoteBox.height<=log.y+2&&log.y+log.height<=form.y+2,'quote, chat and input are ordered on screen');
 assert.ok(form.y+form.height<=page.viewportSize().height+2,JSON.stringify({input:await compose.locator('textarea').getAttribute('id'),viewport:page.viewportSize(),form,quoteBox,log}));
 assert.ok(log.height>=48&&await history.evaluate(el=>getComputedStyle(el).overflowY)==='auto','history has its own scroller');
 return quoteBox.height;
}
async function inspectMobileComposer(page,input,mode) {
 const form=input.locator('xpath=ancestor::form');
 const send=form.locator('button[type="submit"]');
 const previous=await input.inputValue();
 const measure=()=>input.evaluate(el=>({width:el.clientWidth,height:el.clientHeight,scrollHeight:el.scrollHeight}));
 await input.fill('');
 const single=await measure();
 const [field,button,bar]=await Promise.all([input.boundingBox(),send.boundingBox(),form.boundingBox()]);
 assert.ok(single.height>=40&&single.height<=48,mode+' starts at one text row '+JSON.stringify(single));
 assert.ok(button.x>=field.x+field.width-1&&Math.abs(button.y-field.y)<3,mode+' send shares the input row');
 assert.ok(bar.height<=60,mode+' empty composer is compact, height '+bar.height);
 await input.fill('长消息自动换行，继续保留插入光标。'.repeat(18));
 const long=await measure();
 assert.ok(long.height>single.height&&long.height<=110&&long.scrollHeight>long.height,mode+' long text grows then scrolls');
 await input.fill('');
 const cdp=await page.context().newCDPSession(page);
 await cdp.send('Input.imeSetComposition',{text:'nihao',selectionStart:5,selectionEnd:5});
 assert.equal(await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,isComposing:true,bubbles:true,cancelable:true}))),true);
 await cdp.send('Input.insertText',{text:'你好'});
 await cdp.detach();
 await input.press('Enter');
 assert.equal(await input.inputValue(),'你好\n',mode+' can confirm a candidate and add a line without sending');
 assert.equal(await page.evaluate(()=>window.capturedQuestion?.input?.question||window.capturedQuestion?.question),undefined);
 await input.fill(previous);
 assert.equal((await measure()).height,single.height,mode+' editor shrinks with its draft');
}

async function checkSummaryTabs(page) {
 const panel=page.locator('.reader-assistant:visible');
 const tabs=panel.locator('.summary-mode-choices button');
 const geometry=()=>panel.evaluate(el=>{
  const fixed=[el,...el.querySelectorAll('.assistant-head,.reader-assistant-nav,.analysis-heading,.summary-mode-choices,.summary-mode-choices button,.summary-view-body')];
  return fixed.map(node=>{
   const {x,y,width,height}=node.getBoundingClientRect();
   return [x,y,width,height];
  });
 });
 async function checkScroll(scroller,expected,composer) {
  const composerBefore=await composer?.boundingBox();
  const fixture=await scroller.evaluateHandle(el=>{
   const fixture=document.createElement('p');
   fixture.textContent='可滚动的本地测试内容。'.repeat(800);
   el.append(fixture);
   return fixture;
  });
  try {
   assert.ok(await scroller.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop>0;}),'long content can scroll');
   assert.deepEqual(await geometry(),expected,'long content and scrolling leave tab frames in place');
   if(composer)assert.deepEqual(await composer.boundingBox(),composerBefore,'scrolling history keeps the composer fixed');
  } finally {
   await fixture.evaluate(el=>el.remove());
   await fixture.dispose();
   await scroller.evaluate(el=>{el.scrollTop=0;});
  }
 }
 assert.equal(await tabs.count(),4);
 let expected;
 for(const index of [0,1,2,3,2,1,0]){
  await tabs.nth(index).click();
  assert.equal(await tabs.nth(index).getAttribute('aria-pressed'),'true');
  const bounds=await geometry();
  expected??=bounds;
  assert.deepEqual(bounds,expected,'panel, both tab rows, four buttons, and content viewport stay fixed');
  if(index===2){
   const composer=panel.locator('.plot-composer');
   const before=await composer.boundingBox();
   assert.ok(before.y>=bounds[0][1]&&before.y+before.height<=bounds[0][1]+bounds[0][3]+1,'composer fits in the drawer');
   await checkScroll(panel.locator('.reader-chat-history'),expected,composer);
  } else {
   await checkScroll(panel.locator('.summary-view-body'),expected);
  }
  assert.deepEqual(await geometry(),expected,'content scrolling leaves the tab frames in place');
 }
}
try{
 for(const mobile of [false,true])for(const mode of ['english','chinese','research']){
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1365,height:900},isMobile:mobile,hasTouch:mobile});
  await ctx.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}
   if(url.pathname.endsWith('/lib/local-assist/transport.ts'))return route.fulfill({contentType:'text/javascript',body:"import {defaultAnalysisSettings} from '../analysis-types.ts';export async function localAssistSettingsRequest(_o,_s,next){return {settings:next||defaultAnalysisSettings,connection:{configured:true,model:'deepseek-flash'}};}export async function assistFetch(payload){window.capturedQuestion=payload;return Response.json({error:'Synthetic test captured'},{status:503});}"});
   if(url.pathname.endsWith('/lib/local-assist/reading.ts'))return route.fulfill({contentType:'text/javascript',body:"export async function localReadingFetch(book,input){window.capturedQuestion={book,input};return Response.json({error:'Synthetic test captured'},{status:503});}export async function runLocalSummary(){throw Error('Unexpected summary');}"});
   return route.continue();
  });
  const page=await ctx.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/?layout='+(mobile?'phone':'desktop')+'&design=4'+(mode==='research'?'&reader=research':''),{waitUntil:'domcontentloaded'});
  if(mode!=='research'){
   await page.locator('.reading-shelf-continue').waitFor();
   if(mode==='chinese'){await page.locator('a[href="/chinese"]').filter({visible:true}).click();await page.locator('.reading-shelf-continue').waitFor();}
   await page.locator('.reading-shelf-continue').click();
  }
  const selector=mode==='research'?'.rpv-text-layer span':'.paged-reader-stack [data-paged-paragraph],.mobile-scroll-content [data-paged-paragraph]';
  await page.locator(selector).first().waitFor();
  if(mode==='research')await page.locator('.rpv-page[aria-busy="false"]').first().waitFor();
  const text=await page.locator(selector).first().evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));return selection.toString();});
  if(mode==='research')await page.getByRole('button',{name:'AI 助读',exact:true}).click();
  if(mode==='research'){
   const panel=page.getByRole('tabpanel').filter({visible:true});
   await panel.getByRole('button',{name:'翻译选文',exact:true}).waitFor();
   await panel.getByRole('button',{name:'深度解读',exact:true}).waitFor();
   assert.equal(await panel.getByRole('button',{name:/提问|问答/}).count(),0);
   assert.equal(await panel.getByRole('textbox').count(),0);
   assert.equal(await panel.locator('blockquote').first().innerText(),text);
   const button=(name,root=page)=>root.getByRole('button',{name,exact:true}).filter({visible:true});
   await page.getByRole('tab',{name:'问答',exact:true}).filter({visible:true}).click();
   const quote=page.getByLabel('引用原文内容',{exact:true}),pending=page.getByLabel('待引用原文内容',{exact:true});
   const draft='把这段原文和论点联系起来。',input=page.locator('#research-question:visible');
   if(mobile)await inspectMobileComposer(page,input,mode);
   await pending.waitFor();assert.equal(await pending.innerText(),text);
   await input.fill(draft);assert.equal(await pending.innerText(),text);
   const quoteHeight=await inspectChatLayout(page);
   await button('引用选文').click();await quote.waitFor();
   assert.equal(await quote.innerText(),text);
   assert.match(await page.getByRole('region',{name:'本次提问引用'}).innerText(),/已引用.*第 1 页/s);
   const translation=page.locator('.research-translation-overlay');
   await translation.waitFor();
   await button('更换引用').click();
   const picker=page.getByRole('region',{name:'选取引用原文'});
   await picker.waitFor();assert.ok(await button('使用这段选文',picker).isDisabled());
   await translation.waitFor({state:'hidden'});
   assert.equal(await page.evaluate(()=>getSelection().toString()),'','replacement starts without the old native PDF selection');
   const selectNext=async()=>{
    // The translation toolbar floats over the PDF. Use a line that a reader can
    // actually drag or long-press, with both endpoints inside the text layer.
    const target=await page.locator(selector).evaluateAll((spans,oldQuote)=>{
     for(const span of spans){
      const value=span.textContent.trim();
      if(value===oldQuote||value.length<8)continue;
      const {x,y,width,height}=span.getBoundingClientRect(),middle=y+height/2;
      const hit=offset=>span.contains(document.elementFromPoint(x+offset,middle));
      if(width>4&&[1,width*.2,width/2,width-1].every(hit))return {x,width,middle,value};
     }
     return null;
    },text);
    assert.ok(target,'an unobscured PDF line is available for a replacement quote');
    const {x,width,middle}=target;
    if(mobile){
     const touch=await ctx.newCDPSession(page);
     await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+width*.2,y:middle}]});
     await page.waitForFunction(()=>!!getSelection()?.toString().trim());
     await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
     await touch.detach();
    }else{
     await page.mouse.move(x+1,middle);await page.mouse.down();await page.mouse.move(x+width-1,middle,{steps:10});await page.mouse.up();
    }
    const selected=await page.evaluate(()=>getSelection().toString().trim());
    assert.ok(selected&&target.value.includes(selected),'replacement comes from the visible PDF line');
    return selected;
   };
   const next=await selectNext();assert.notEqual(next,text);await pending.waitFor();assert.equal(await pending.innerText(),next);
   const prefix=mobile?'phone':'desktop';
   await page.screenshot({animations:'disabled',path:path.join(out,prefix+'-research-picker.png')});
   await button('取消',picker).click();await quote.waitFor();assert.equal(await quote.innerText(),text);
   await translation.waitFor();
   assert.equal(await page.evaluate(()=>getSelection().toString()),'','cancel releases the discarded native PDF selection');
   await button('更换引用').click();await picker.waitFor();await selectNext();await pending.waitFor();
   await button('使用这段选文',picker).click();await quote.waitFor();assert.equal(await quote.innerText(),next);
   await translation.waitFor();
   assert.equal(await input.inputValue(),draft);
   await page.screenshot({animations:'disabled',path:path.join(out,prefix+'-research.png')});
   // The dark skin must not paint opaque text and highlight over the PDF canvas.
   await page.evaluate(()=>{document.documentElement.dataset.appSkin='neon-dusk';document.documentElement.dataset.appTheme='dark';});
   const colors=await page.locator(selector).first().evaluate(el=>{const s=getComputedStyle(el,'::selection');return [s.color,s.backgroundColor];});
   assert.equal(colors[0],'rgba(0, 0, 0, 0)');assert.match(colors[1],/^rgba\(.+, 0\./);
   assert.equal(await page.evaluate(()=>window.capturedQuestion?.input?.question),undefined);
   if(mobile){
    await input.focus();await button('发送',panel).tap();
    assert.ok(await input.evaluate(el=>document.activeElement===el),'touch send keeps the research editor focused');
   } else await button('发送',panel).click();
   await page.waitForFunction(()=>window.capturedQuestion?.input?.question);
   const sent=await page.evaluate(()=>window.capturedQuestion.input);
   assert.equal(sent.selection.text,next);assert.equal(sent.selection.page,1);
   await button('移除引用选文').click();await quote.waitFor({state:'hidden'});assert.equal(await input.inputValue(),draft);
   assert.equal(await inspectChatLayout(page),quoteHeight,'the empty reference retains its size');
   checks.push(prefix+' research: draft and selected text survive focus changes, cancel retains old quote, confirm sends exact page and text, removal preserves draft, dark PDF highlight stays transparent');
   await ctx.close();
   continue;
  }
  await page.getByRole('button',{name:'围绕选文提问',exact:true}).click();
  const quote=page.getByLabel('引用原文内容',{exact:true});await quote.waitFor();assert.equal(await quote.innerText(),text);
  const composer=page.locator(mode==='english'?'#plot-question':'#zh-content-question');
  if(mobile)await inspectMobileComposer(page,composer,mode);
  await composer.fill('请解释我选中的这段话');assert.equal(await quote.innerText(),text);
  const quoteHeight=await inspectChatLayout(page);
  await page.screenshot({path:path.join(out,(mobile?'phone':'desktop')+'-'+mode+'.png')});
  const send=page.getByRole('button',{name:mode==='english'?'发送问题':'发送',exact:true});
  if(mobile){
   await composer.focus();await send.tap();
   assert.ok(await composer.evaluate(el=>document.activeElement===el),'touch send keeps the reading editor focused');
  } else await send.click();
  await page.waitForFunction(()=>window.capturedQuestion);
  const captured=await page.evaluate(()=>window.capturedQuestion);const input=captured.input||captured;
  if(mode==='english'){const p=captured.book.chapters[input.anchor.start.chapter].paragraphs[input.anchor.start.paragraph];assert.equal(p.slice(input.anchor.start.offset,input.anchor.end.offset),text);}
  else assert.equal(input.selection,text);
  await composer.fill('继续保留这条草稿');
  await page.getByRole('button',{name:'移除提问引用',exact:true}).click();await quote.waitFor({state:'hidden'});assert((await composer.inputValue()).length>0);
  assert.equal(await inspectChatLayout(page),quoteHeight,'the empty reference retains its size');
  if(mode==='english'&&!mobile){
   await page.getByRole('complementary',{name:'阅读助手',exact:true}).getByRole('button',{name:'收起阅读助手',exact:true}).click();
   const word=await page.locator('.paged-reader-stack [data-paged-paragraph] .word').first().evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);getSelection().removeAllRanges();getSelection().addRange(r);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));return el.textContent;});
   await page.getByRole('button',{name:'围绕选文提问',exact:true}).click();await quote.waitFor();assert.equal(await quote.innerText(),word);
  }
  checks.push((mobile?'Phone':'Desktop')+' '+mode+': selected source visible, typing retains quote, removal preserves draft, captured request matches selection');
  for(const viewport of mobile?[{width:390,height:844},{width:320,height:568},{width:844,height:390}]:[{width:1365,height:900},{width:1024,height:640}]){
   await page.setViewportSize(viewport);
   await checkSummaryTabs(page);
   checks.push(mode+' '+viewport.width+'×'+viewport.height+': stable assistant bounds, scrollable content, anchored composer');
  }
  await ctx.close();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(JSON.stringify({checks,errors,external},null,2));
}finally{await browser.close();}
