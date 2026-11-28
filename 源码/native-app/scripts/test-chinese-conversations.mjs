import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const origin = 'http://127.0.0.1:1439';
const reader = path.resolve(import.meta.dirname,'../..').replaceAll('\\','/');
const shots=path.resolve(import.meta.dirname,'../test-results/chinese-conversations');
await mkdir(shots,{recursive:true});
const browser = await chromium.launch({executablePath:process.env.EDGE_EXECUTABLE,channel:'msedge'});
try {
  for (const mobile of [false,true]) {
    const context = await browser.newContext({viewport:mobile?{width:320,height:760}:{width:1365,height:900},isMobile:mobile,hasTouch:mobile});
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(/^https?:$/.test(url.protocol)&&url.origin!==origin) return route.abort();
      if(url.pathname.endsWith('/lib/local-assist/transport.ts')) return route.fulfill({
        contentType:'text/javascript',
        body:`import {defaultAnalysisSettings} from '../analysis-types.ts';
        export async function localAssistSettingsRequest(_owner,_signal,next){
          return {settings:next||defaultAnalysisSettings,connection:{configured:true,model:'deepseek-flash'}};
        }
        export async function assistFetch({input,sources}){
          (window.chineseSent??=[]).push(input);
          if(input.question==='先讨论这个段落') await new Promise(resolve=>window.releaseChineseAnswer=resolve);
          return Response.json({result:{title:'模拟解答',primary:'已回答 '+input.question,scope:input.scope,scopeKey:input.scopeKey,contentRevision:input.contentRevision,sections:[],citations:sources.slice(0,1)}});
        }`,
      });
      return route.continue();
    });
    const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
    const getChat=async name=>{await button('切换对话').click();await button('打开对话 '+name).click();};
    await page.goto(origin+'/?design=4&layout='+(mobile?'phone':'desktop'));
    await page.locator('.reading-shelf-continue').waitFor();
    await page.locator('a[href="/chinese"]').filter({visible:true}).click();
    await page.locator('.reading-shelf-continue').click();
    const paragraphs=page.locator('.paged-reader-stack [data-paged-paragraph],.mobile-scroll-content [data-paged-paragraph]');
    const selectCurrent=async()=>{
      const text=await paragraphs.first().evaluate(el=>{
        const range=document.createRange();range.selectNodeContents(el);
        const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
        el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
        return selection.toString();
      });
      await button('围绕选文提问').click();
      return text;
    };
    const text=await selectCurrent();
    const input=page.locator('#zh-content-question'),quote=page.getByLabel('引用原文内容',{exact:true});
    assert.equal(await quote.innerText(),text);
    await input.fill('先讨论这个段落');await button('发送').click();
    await page.waitForFunction(()=>typeof window.releaseChineseAnswer==='function');
    await button('新建对话').click();
    assert.equal(await input.inputValue(),'');
    assert.equal(await quote.count(),0);
    await input.fill('新话题的第一个问题');await button('发送').click();
    await page.getByText('已回答 新话题的第一个问题',{exact:true}).waitFor();
    let calls=await page.evaluate(()=>window.chineseSent);
    assert.equal(calls[0].selection,text);assert.equal(calls[1].selection,undefined);assert.deepEqual(calls[1].history,[]);
    await input.fill('另一条会话的草稿');
    await page.evaluate(()=>window.releaseChineseAnswer());
    await getChat('先讨论这个段落');
    await page.getByText('已回答 先讨论这个段落',{exact:true}).waitFor();
    assert.equal(await quote.count(),0);
    await input.fill('接着刚才的答案说');await button('发送').click();
    await page.getByText('已回答 接着刚才的答案说',{exact:true}).waitFor();
    calls=await page.evaluate(()=>window.chineseSent);
    assert.equal(calls[2].selection,undefined);
    assert.deepEqual(calls[2].history.map(turn=>turn.question),['先讨论这个段落']);
    await button('关闭AI助手').click();
    await selectCurrent();
    assert.equal(await button('切换对话').getAttribute('title'),'先讨论这个段落');
    await input.fill('引文草稿');
    await button('切换对话').click();
    await page.getByRole('button',{name:'打开对话 新话题的第一个问题'}).waitFor();
    await page.screenshot({animations:'disabled',path:path.join(shots,(mobile?'phone':'desktop')+'-conversations.png')});
    await button('打开对话 新话题的第一个问题').click();
    assert.equal(await input.inputValue(),'另一条会话的草稿');assert.equal(await quote.count(),0);
    await getChat('先讨论这个段落');
    assert.equal(await input.inputValue(),'引文草稿');assert.equal(await quote.innerText(),text);
    await button('移除提问引用').click();
    assert.equal(await input.inputValue(),'引文草稿');
    const title=await button('切换对话').getAttribute('title');
    await button('深度解读').click();
    const checkbox=page.getByRole('checkbox',{name:'防剧透模式'}),run=button('解读所选内容');
    const [a,b]=await Promise.all([checkbox.boundingBox(),run.boundingBox()]);
    assert.ok(a&&b&&Math.abs(a.y+a.height/2-b.y-b.height/2)<6,'depth spoiler should share the run button row');
    await page.screenshot({animations:'disabled',path:path.join(shots,(mobile?'phone':'desktop')+'-depth.png')});
    await checkbox.uncheck();assert.equal(await checkbox.isChecked(),false);
    await button('阅读提问').click();assert.equal(await button('切换对话').getAttribute('title'),title);
    await button('关闭AI助手').click();
    await button(mobile?'返回书架':'返回中文书架').click();
    await page.locator('.reading-shelf-continue').waitFor();
    await page.reload();
    await page.locator('.reading-shelf-continue').click();
    if(!await button('切换对话').isVisible()) await button(mobile?'打开 AI 助读':'打开AI助手').click();
    await button('切换对话').waitFor();
    assert.equal(await button('切换对话').getAttribute('title'),title);
    assert.equal(await input.inputValue(),'引文草稿');
    await getChat('新话题的第一个问题');assert.equal(await input.inputValue(),'另一条会话的草稿');
    // Construct the preceding release's session value using the actual local book.
    // A fresh document mount must migrate both its answer and its unsent draft.
    if(!mobile) {
      await button('关闭AI助手').click();await button('返回中文书架').click();
      await page.locator('.reading-shelf-continue').waitFor();
      await page.evaluate(async reader=>{
        const base='/@fs/'+reader+'/lib/local-data/';
        const {localList,localSet,activeLocalWorkspace}=await import(base+'database.ts');
        const owner=activeLocalWorkspace();
        const item=(await localList(owner,'chinese:session:')).find(row=>row.value?.value?.conversations?.threads.some(thread=>thread.data.turns.some(turn=>turn.question==='新话题的第一个问题')));
        if(!item) throw Error('Synthetic Chinese session missing');
        const record=item.value,saved=record.value;
        const turns=saved.conversations.threads.flatMap(thread=>thread.data.turns);
        const original=turns.find(turn=>turn.question==='先讨论这个段落');
        const legacy={...saved,selected:original.selection,contentView:'question',question:'旧会话输入草稿',
          messages:[{...original,question:'旧版原问题'}, {...original,view:'book',question:'梳理全书'}]};
        delete legacy.conversations;
        await localSet(owner,item.key,{...record,value:legacy});
      },reader);
      await page.reload();
      await page.locator('.reading-shelf-continue').click();
      await button('打开AI助手').click();
      assert.equal(await button('切换对话').getAttribute('title'),'旧版原问题');
      assert.equal(await input.inputValue(),'旧会话输入草稿');
      assert.equal(await quote.innerText(),text);
      assert.equal(await page.getByRole('log',{name:'中文阅读问答记录'}).getByText('梳理全书').count(),0);
      await button('切换对话').click();await button('重命名 旧版原问题').click();
      await page.getByRole('textbox',{name:'对话名称'}).fill('人物线索');
      await button('保存').click();await button('打开对话 人物线索').click();
      await button('新建对话').click();await button('切换对话').click();
      await button('删除 新对话').click();await button('确认删除').click();await button('打开对话 人物线索').click();
      assert.equal(await input.inputValue(),'旧会话输入草稿');

      // Keep the draft idle timer from expiring while a reader is still editing.
      // A completed answer and each management action must commit independently.
      await page.evaluate(() => {
        const schedule=window.setTimeout.bind(window);
        window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===450?60_000:delay,...args);
      });
      const durable=async(option)=>{
        await page.waitForFunction(async({reader,option})=>{
          const {localList,activeLocalWorkspace}=await import('/@fs/'+reader+'/lib/local-data/database.ts');
          const rows=await localList(activeLocalWorkspace(),'chinese:session:');
          return rows.some(({value})=>{
            const store=value?.value?.conversations;
            if(!store)return false;
            const selected=store.threads.find(t=>t.id===store.activeId);
            return selected?.title===option.title && store.threads.length===option.count &&
              (!option.question||selected.data.turns.some(turn=>turn.question===option.question));
          });
        },{reader,option},{timeout:4000});
      };
      await input.fill('刷新后保留这条回答');await button('发送').click();
      await page.getByText('已回答 刷新后保留这条回答',{exact:true}).waitFor();
      await input.fill('继续编辑');await input.fill('还在继续编辑');
      await durable({title:'人物线索',count:1,question:'刷新后保留这条回答'});
      await page.reload();
      const shelf=page.locator('.reading-shelf-continue');
      await Promise.race([shelf.waitFor(),button('打开AI助手').waitFor()]);
      if(await shelf.isVisible()) await shelf.click();
      await button('打开AI助手').waitFor();
      if(!await button('关闭AI助手').isVisible()) await button('打开AI助手').click();
      await page.getByText('已回答 刷新后保留这条回答',{exact:true}).waitFor().catch(async error=>{
        throw Error('Completed question after reload: '+(await page.locator('body').innerText()).slice(-1600),{cause:error});
      });

      await page.evaluate(()=>{
        const schedule=window.setTimeout.bind(window);
        window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===450?60_000:delay,...args);
      });
      await button('新建对话').click();await durable({title:'',count:2});
      await getChat('人物线索');await durable({title:'人物线索',count:2});
      await button('切换对话').click();await button('重命名 人物线索').click();
      await page.getByRole('textbox',{name:'对话名称'}).fill('新标题');await button('保存').click();
      await durable({title:'新标题',count:2});
      await button('删除 新对话').click();await button('确认删除').click();await durable({title:'新标题',count:1});
    }
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('PASS '+(mobile?'320px mobile':'desktop')+' Chinese threads, simultaneous replies, explicit/ordinary follow-ups, independent saved drafts, reopen and compact spoiler toggle.');
  }
} finally {await browser.close();}
