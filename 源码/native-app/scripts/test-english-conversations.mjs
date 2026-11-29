import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const reader=path.resolve(import.meta.dirname,'../..');
const bundle=await build({stdin:{contents:"export {runLocalReading} from './lib/local-assist/server-reading'",resolveDir:reader},bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {runLocalReading}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const origin='http://127.0.0.1:1439';
const out=path.join(import.meta.dirname,'../test-results/english-conversations');
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.EDGE_EXECUTABLE,channel:'msedge',headless:true});
try{
  for(const mobile of [false,true]){
    const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1380,height:850},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
    await ctx.addInitScript(()=>{
      window.plotCalls=[];
      // Freeze the draft debounce to test completed actions independently of idle time.
      const schedule=window.setTimeout.bind(window);
      window.setTimeout=(callback,delay,...args)=>schedule(callback,window.freezePlotDebounce&&delay===250?60000:delay,...args);
    });
    await ctx.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(/^https?:/.test(url.protocol)&&url.origin!==origin)return route.abort();
      if(url.pathname.endsWith('/lib/local-assist/transport.ts'))return route.fulfill({contentType:'text/javascript',body:`
        import {defaultAnalysisSettings} from '../analysis-types.ts';
        export async function localAssistSettingsRequest(_owner,_signal,next){return {settings:next||defaultAnalysisSettings,connection:{configured:true,model:'deepseek-flash'}};}
        export async function assistFetch(payload){
          window.plotCalls.push(payload);
          if(payload.task!=='reading')return Response.json({error:'Unexpected mock call'},{status:503});
          if(payload.input.question==='quoted question')await new Promise(resolve=>window.finishPlotAnswer=resolve);
          return Response.json({result:{task:'question',mode:'deepseek',title:'本地结果',primary:'合成回答 '+payload.input.question,modules:[],range:'合成原文',source:''}});
        }`});
      return route.continue();
    });
    const page=await ctx.newPage();
    page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
    const input=page.locator('#plot-question');
    const request=async text=>{await input.fill(text);await input.press('Enter');await page.waitForFunction(q=>window.plotCalls.some(item=>item.input?.question===q),text);};
    const openShelf=async()=>{
      await page.goto(origin+'/?design=4&layout='+(mobile?'phone':'desktop'),{waitUntil:'domcontentloaded'});
      await page.locator('.reading-shelf-continue:visible').click();
      await page.locator('[data-paged-paragraph]').first().waitFor();
    };
    const attach=async()=>{
      const el=page.locator('[data-paged-paragraph]').first();
      await el.evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));});
      await button('围绕选文提问').click();
      await page.getByLabel('引用原文内容',{exact:true}).waitFor();
    };
    await openShelf();
    await attach();
    await page.evaluate(async root=>{
      const db=await import('/@fs/'+root+'/lib/local-data/database.ts');
      window.readEnglishStore=async()=>(await db.localList(db.activeLocalWorkspace(),'conversation:plot:'))[0]?.value;
      window.freezePlotDebounce=true;
    },reader.replaceAll('\\','/'));
    await request('quoted question');
    await button('新建对话').click();
    assert.equal(await input.inputValue(),'');
    assert.equal(await page.getByLabel('引用原文内容',{exact:true}).count(),0);
    await request('independent question');
    await page.getByText('合成回答 independent question',{exact:true}).waitFor();
    await page.evaluate(()=>window.finishPlotAnswer());
    const sendInputs=await page.evaluate(()=>window.plotCalls.filter(p=>p.task==='reading'));
    assert.ok(sendInputs[0].input.anchor&&sendInputs[0].material.selection.text);
    assert.ok(sendInputs[1].input.readingBoundary);
    assert.equal(sendInputs[1].input.anchor,undefined);
    assert.equal(sendInputs[1].material.selection,null);
    assert.deepEqual(sendInputs[1].input.conversation,[]);
    assert.equal(await page.getByText('合成回答 quoted question',{exact:true}).count(),0);
    await input.pressSequentially('B 的草稿',{delay:15});
    await page.waitForFunction(async()=>{const store=await window.readEnglishStore();return store?.threads.length===2&&store.threads.every(thread=>thread.data.turns[0]?.status==='complete');});
    await button('切换对话').click();
    await page.locator('.reading-conversation-popover').evaluate(async menu=>{await Promise.allSettled(menu.getAnimations().map(animation=>animation.finished));});
    await page.screenshot({path:path.join(out,(mobile?'phone':'desktop')+'-conversations.png')});
    await button('打开对话 quoted question').click();
    await page.getByText('合成回答 quoted question',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('引用原文内容',{exact:true}).count(),0);
    const follow='direct follow-up';
    await request(follow);await page.getByText('合成回答 '+follow,{exact:true}).waitFor();
    const payload=await page.evaluate(()=>window.plotCalls.at(-1));
    assert.equal(payload.material.selection,null);
    assert.ok(payload.sources.length,'direct question needs real original evidence');
    const config={model:'deepseek-flash',request:async body=>{
      const sent=JSON.parse(body.prompt);
      assert.equal(sent.selectedText,'');assert.ok(sent.relatedPassages.length>0);assert.deepEqual(sent.conversation,payload.input.conversation);
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({primary:'模拟来源核对',primaryReferences:[sent.relatedPassages[0].id],modules:[]})}}]});
    }};
    const decoded=await runLocalReading(payload,config,new AbortController().signal).catch(error=>{throw new Error(error.message);});
    assert.equal(decoded.primary,'模拟来源核对');
    const boundary=payload.input.readingBoundary;
    const spoiler={...payload,input:{...payload.input,settings:{...payload.input.settings,spoilerFree:true}},sources:[{chapter:boundary.chapter+1,paragraph:0,text:'FUTURE_SENTINEL'}]};
    await assert.rejects(()=>runLocalReading(spoiler,config,new AbortController().signal),/超出本次阅读边界/);
    assert.ok(payload.input.conversation.some(t=>t.content.includes('quoted question')));
    assert.ok(!JSON.stringify(payload).includes('independent question'));
    await button('切换对话').click();await button('打开对话 independent question').click();
    assert.equal(await input.inputValue(),'B 的草稿');
    await page.waitForFunction(async()=>{const store=await window.readEnglishStore();return store?.threads.find(t=>t.id===store.activeId)?.title==='independent question';});
    await button('新建对话').click();
    await page.waitForFunction(async()=>(await window.readEnglishStore())?.threads.length===3);
    await button('切换对话').click();await button('重命名 新对话').click();
    await page.getByLabel('对话名称',{exact:true}).fill('临时会话');await button('保存').click();
    await page.waitForFunction(async()=>(await window.readEnglishStore())?.threads.some(t=>t.title==='临时会话'));
    await button('删除 临时会话').click();await button('确认删除').click();
    await page.waitForFunction(async()=>(await window.readEnglishStore())?.threads.length===2);
    await button('打开对话 independent question').click();
    await page.evaluate(()=>{window.freezePlotDebounce=false;});
    await page.screenshot({path:path.join(out,(mobile?'phone':'desktop')+'-question.png')});
    await button('深度解读').click();const scope=page.getByRole('checkbox',{name:'防剧透模式',exact:true});await scope.check();
    const layout=await scope.evaluate(el=>({size:el.closest('label').getBoundingClientRect().width,inline:el.closest('.plot-composer-actions')?.querySelector('button')?.textContent}));
    assert.ok(layout.size<130&&layout.inline?.includes('解读'),JSON.stringify(layout));
    await page.screenshot({path:path.join(out,(mobile?'phone':'desktop')+'-depth.png')});
    await page.waitForTimeout(350);
    await openShelf();
    await attach();
    assert.equal(await input.inputValue(),'B 的草稿');
    await button('切换对话').click();await button('打开对话 quoted question').click();
    await page.getByText('合成回答 '+follow,{exact:true}).waitFor();
    // Replace only this isolated test profile's document with a legacy flat session.
    await page.route(origin+'/legacy-english',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>旧会话样本</title>'}));
    await page.goto(origin+'/legacy-english');
    const firstBookTitle=await page.evaluate(async ({root,bookId})=>{
      const db=await import('/@fs/'+root+'/lib/local-data/database.ts');
      const owner=db.activeLocalWorkspace(),rows=await db.localList(owner,'conversation:plot:');
      const entry=rows.find(row=>row.value.threads?.some(t=>t.title==='quoted question'));
      const previous=entry.value.threads.find(t=>t.title==='quoted question').data.turns[0];
      await db.localSet(owner,entry.key,{turns:[previous],draft:'原有草稿'});
      const library=await import('/@fs/'+root+'/lib/local-data/library.ts');
      const book=await library.getLocalBook(owner,bookId);
      await library.saveLocalBook(owner,{...book,id:'thread-independent-book',title:'Thread Second Book'});
      return book.title;
    },{root:reader.replaceAll('\\','/'),bookId:sendInputs[0].input.bookId});
    await openShelf();await attach();
    assert.equal(await input.inputValue(),'原有草稿');
    await page.getByText('合成回答 quoted question',{exact:true}).waitFor();
    await button('切换对话').click();assert.equal(await page.locator('.reading-conversation-choice').count(),1);
    await page.keyboard.press('Escape');
    const openOtherBook=async name=>{
      if(mobile)await button('收起阅读助手').click();
      await button('返回书架').click();
      const book=button('继续阅读 '+name).or(button('阅读 '+name));await book.first().click();
      await attach();
    };
    await input.fill('首本专用草稿');await openOtherBook('Thread Second Book');
    assert.equal(await input.inputValue(),'');assert.equal(await page.locator('.plot-turn').count(),0);
    await input.fill('另一本的草稿');await openOtherBook(firstBookTitle);
    assert.equal(await input.inputValue(),'首本专用草稿');
    await page.getByText('合成回答 quoted question',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    await ctx.close();
    console.log('PASS '+(mobile?'phone':'desktop')+' English conversation routing, direct and quoted questions, delayed response, draft/history restoration and inline depth spoiler checkbox.');
  }
}finally{await browser.close();}
