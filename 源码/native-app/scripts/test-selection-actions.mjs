// Isolated design preview. Local selection and navigation run without sending AI requests.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE ||
  'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
const origin=process.env.TRANSIGHT_PREVIEW_ORIGIN||'http://127.0.0.1:1439';
const database='/@fs/'+path.resolve(import.meta.dirname,'../../lib/local-data/database.ts').replaceAll('\\','/');
const output=path.resolve(import.meta.dirname,'../test-results/selection-actions');
await mkdir(output,{recursive:true});

async function swipeStripToEnd(session,strip) {
  const {x,y,width,height}=await strip.boundingBox();
  const first=x+width*.86,last=x+width*.14,center=y+height/2;
  const touch=(type,at)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:at===undefined?[]:[{x:at,y:center,id:1}]});
  await touch('touchStart',first);
  for(let step=1;step<=12;step++)await touch('touchMove',first+(last-first)*step/12);
  await touch('touchEnd');
}

async function readingPosition(page) {
  return page.evaluate(()=>{
    const surface=document.querySelector('.paged-reader-viewport,.mobile-scroll-reader-viewport,.rpv-original-viewport');
    return {x:surface.scrollLeft,y:surface.scrollTop,page:surface.querySelector('[data-reader-page]')?.dataset.readerPage
      ?? surface.querySelector('canvas')?.dataset.renderedPage ?? null,route:location.href};
  });
}

async function savedColors({database,mode,text,waitForBlue}) {
  const {localList}=await import(database);
  const prefix={english:'english:annotations:',chinese:'chinese:state:',research:'research:paper:'}[mode];
  const rows=await localList('design-preview-v4',prefix);
  const colors=rows.flatMap(({value})=>mode==='research'?value.highlights??[]:value.annotations??[])
    .filter(record=>(record.quote??record.range?.text)===text).map(record=>record.color);
  return waitForBlue?colors.includes('blue'):colors;
}

const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  for(const mobile of [false,true])for(const mode of ['english','chinese','research']){
    const reducedMotion=mobile&&mode==='chinese'?'reduce':'no-preference';
    const context=await browser.newContext({viewport:mobile?{width:320,height:760}:{width:1365,height:900},isMobile:mobile,hasTouch:mobile,reducedMotion});
    const errors=[];
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(/^https?:$/.test(url.protocol)&&url.origin!==origin){errors.push(url.href);return route.abort();}
      return route.continue();
    });
    await context.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedExcerpt=text;}}}));
    const page=await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/?layout='+(mobile?'phone':'desktop')+'&design=4'+(mode==='research'?'&reader=research':''),{waitUntil:'domcontentloaded'});
    if(mode!=='research'){
      await page.locator('.reading-shelf-continue').waitFor();
      if(mode==='chinese')await page.locator('a[href="/chinese"]').filter({visible:true}).click();
      await page.locator('.reading-shelf-continue').click();
    }
    const toolbar=page.locator('[data-reader-selection-actions]:visible');
    const strip=toolbar.locator('.reader-selection-scroll');
    const button=(name,root=toolbar)=>root.getByRole('button',{name,exact:true});
    const press=locator=>mobile?locator.tap():locator.click();
    const content=mode==='research'?'.rpv-page .rpv-text-layer span':'.paged-reader-stack [data-paged-paragraph],.mobile-scroll-content [data-paged-paragraph]';
    const choose=async (sentence=false,index=0)=>{
      const source=page.locator(content).filter({hasText:mode==='chinese'?/\p{Script=Han}/u:/[A-Za-z]{2,}/}).nth(index);
      await source.waitFor();
      const text=await source.evaluate((element,{mode,sentence})=>{
        const original=element.textContent;
        const match=mode==='chinese'?original.match(/\p{Script=Han}{1,3}/u):original.match(/[A-Za-z]{2,}/);
        const start=match.index,end=sentence?Math.min(original.length,start+36):start+match[0].length;
        const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT),range=document.createRange();
        let offset=0,started=false,node;
        while(node=walker.nextNode()){
          const limit=offset+node.length;
          if(!started&&start<limit){range.setStart(node,start-offset);started=true;}
          if(started&&end<=limit){range.setEnd(node,end-offset);break;}
          offset=limit;
        }
        const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
        element.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
        return range.toString().trim();
      },{mode,sentence});
      await button('跨页选择').waitFor();
      return text;
    };
    const close=async()=>{
      const label={english:'收起阅读助手',chinese:'关闭AI助手',research:'收起科研助手'}[mode];
      await press(button(label,page.locator('.reader-assistant:visible')));
    };
    try{
      const viewport=page.locator('.rpv-original-viewport');
      if(mode==='research'){
        await page.locator('.rpv-page[aria-busy="false"] canvas[data-rendered-page]').waitFor();
        if(!mobile)await page.locator('.rpv-translated-page[aria-busy="false"] canvas[data-rendered-page]').waitFor();
      }
      const paperBefore=mode==='research'?await viewport.boundingBox():null;
      if(mode==='chinese'){
        const action=async name=>{
          if(mobile)await press(page.getByRole('button',{name:'更多阅读操作',exact:true}));
          await press(page.getByRole('button',{name,exact:true}).filter({visible:true}));
        };
        await action('添加书签');
        await action('取消书签');
        if(!mobile)assert.equal(await page.getByRole('button',{name:'添加书签'}).getAttribute('aria-pressed'),'false');
      }
      let text=await choose();
      if(mode==='research'){
        const blank=await viewport.evaluate(el=>{
          const r=el.getBoundingClientRect();
          return {x:Math.ceil(r.left+3),y:Math.floor(r.bottom-6)};
        });
        if(mobile)await page.touchscreen.tap(blank.x,blank.y);
        else await page.mouse.click(blank.x,blank.y);
        await toolbar.waitFor({state:'hidden'});
        text=await choose();

        assert.equal(await page.locator('.reader-assistant:visible').count(),0,'selecting text keeps the PDF full width');
        assert.deepEqual(await viewport.boundingBox(),paperBefore);
      }
      const translation=mode==='chinese'?'解释字词':'翻译 / 解析';
      const labels=['跨页选择','划线','批注','围绕选文提问',translation,'深度解读','复制原文','关闭选文操作'];
      const actions=toolbar.getByRole('button');
      assert.deepEqual(await actions.evaluateAll(buttons=>buttons.map(el=>el.getAttribute('aria-label')||el.textContent.trim())),labels);
      assert(await toolbar.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth+.5&&r.top>=0&&r.bottom<=innerHeight+.5;
      }),'toolbar stays within the viewport');
      if(mobile){
        const session=await context.newCDPSession(page);
        const position=await readingPosition(page);
        const nativeText=await page.evaluate(()=>getSelection()?.toString());
        const metrics=await strip.evaluate(el=>{
          const bounds=el.getBoundingClientRect();
          const buttons=[...el.querySelectorAll('button')].map(b=>b.getBoundingClientRect());
          return {width:el.clientWidth,scrollWidth:el.scrollWidth,left:el.scrollLeft,firstVisible:buttons[0].left>=bounds.left-.5&&buttons[0].right<=bounds.right+.5,
            oneRow:buttons.every(b=>Math.abs(b.top-buttons[0].top)<1),targets:buttons.every(b=>b.width>=44&&b.height>=44),
            docWidth:document.documentElement.scrollWidth,screenWidth:innerWidth};
        });
        assert(metrics.oneRow&&metrics.targets&&metrics.firstVisible,'single row with 44px targets and cross-page visible first');
        assert(metrics.left===0&&metrics.scrollWidth>metrics.width&&metrics.docWidth<=metrics.screenWidth+1,'overflow stays in the action strip');
        if(reducedMotion==='reduce'){
          assert(await toolbar.evaluate(el=>matchMedia('(prefers-reduced-motion: reduce)').matches&&getComputedStyle(el).animationName==='none'),
            'the selection bar appears without animation when reduced motion is enabled');
        }
        await page.screenshot({path:path.join(output,'phone-'+mode+'.png')});
        for(let gesture=0;gesture<4;gesture++){
          await swipeStripToEnd(session,strip);
          if(await strip.evaluate(el=>el.scrollLeft+el.clientWidth>=el.scrollWidth-1))break;
        }
        const last=button('关闭选文操作');
        assert(await last.evaluate(el=>{
          const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))&&r.right<=innerWidth;
        }),'the last action is visible and hittable after a finger swipe');
        assert.deepEqual(await readingPosition(page),position,'swiping the menu leaves the document in place');
        assert.equal(await page.evaluate(()=>getSelection()?.toString()),nativeText,'a menu swipe preserves the native selection');
        await page.screenshot({path:path.join(output,'phone-'+mode+'-scrolled.png')});
        await press(button('复制原文'));
        assert.equal(await page.evaluate(()=>window.copiedExcerpt),text,'swiping keeps the original excerpt available');
        await press(last);
        await toolbar.waitFor({state:'hidden'});
        text=await choose();
        await press(button('跨页选择'));
        const finish=page.getByRole('button',{name:mode==='research'?'结束接续':'取消选段',exact:true}).filter({visible:true}).first();
        await press(finish);
        text=await choose();
        await session.detach();
      }else{
        assert(await actions.evaluateAll(items=>items.every(el=>{
          const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;
        })));
        await page.screenshot({path:path.join(output,'desktop-'+mode+'.png')});
      }
      await press(button('批注'));
      const note=page.getByRole('dialog').filter({visible:true});
      assert.equal(await note.locator('blockquote').innerText(),text);
      if(mode==='research'){
        assert.equal(await page.locator('.reader-assistant:visible').count(),0,'annotation opens independently');
        assert.deepEqual(await viewport.boundingBox(),paperBefore);
      }
      await page.keyboard.press('Escape');
      await note.waitFor({state:'hidden'});
      text=await choose();
      const query={database,mode,text};
      const beforeColors=await page.evaluate(savedColors,query);
      const palette=page.getByRole('dialog',{name:'划线颜色',exact:true});
      await press(button('划线'));
      await palette.waitFor();
      for(const color of ['黄色','绿色','蓝色','粉色'])await button(color,palette).waitFor();
      await page.waitForFunction(mobile=>{
        const colors=document.querySelectorAll('[role="dialog"][aria-label="划线颜色"] button');
        return colors.length===4&&Array.from(colors).every(el=>{
          const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+.5&&r.top>=0&&r.bottom<=innerHeight+.5&&
            (!mobile||r.height>=44&&r.width>=44)&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
      },mobile);
      await page.keyboard.press('Escape');
      await palette.waitFor({state:'hidden'});
      assert.deepEqual(await page.evaluate(savedColors,query),beforeColors,'dismissing colors makes no write');
      await press(button('划线'));
      if(mobile)await page.screenshot({path:path.join(output,'phone-'+mode+'-colors.png')});
      if(mobile)await press(button('蓝色',palette));
      else{
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
        assert(await button('蓝色',palette).evaluate(el=>el===document.activeElement));
        await page.keyboard.press('Enter');
      }
      await palette.waitFor({state:'hidden'});
      const annotation=page.getByRole('dialog').filter({has:page.locator('textarea')});
      const draft=annotation.getByRole('textbox');
      await annotation.waitFor();
      assert.equal(await annotation.locator('blockquote').innerText(),text,'choosing a color opens its exact excerpt');
      assert.equal(await draft.inputValue(),'');
      await page.waitForFunction(()=>document.activeElement?.matches('[role="dialog"] textarea'));
      const saveAnnotation=annotation.getByRole('button',{name:/^保存(?:批注|笔记)$/});
      await press(saveAnnotation);
      await annotation.waitFor({state:'hidden'});
      await page.waitForFunction(savedColors,{...query,waitForBlue:true});
      const mark=page.locator(mode==='research'?'.rpv-saved-highlights [data-color="blue"]':'.paged-reader-stack mark[data-color="blue"],.mobile-scroll-content mark[data-color="blue"]');
      await mark.first().waitFor({state:'attached'});
      assert.deepEqual(await page.evaluate(savedColors,query),['blue'],'the selected color and exact excerpt were stored once');
      text=await choose();
      await press(button('划线'));
      assert.equal(await button('蓝色',palette).getAttribute('aria-pressed'),'true');
      await press(button('蓝色',palette));
      await palette.waitFor({state:'hidden'});
      await annotation.waitFor();
      const noteText='同一条划线的批注';
      await draft.fill(noteText);
      await press(saveAnnotation);
      await annotation.waitFor({state:'hidden'});
      assert.deepEqual(await page.evaluate(savedColors,query),['blue'],'choosing the current color keeps one annotation');
      text=await choose();
      await press(button('批注'));
      assert.equal(await draft.inputValue(),noteText);
      await press(saveAnnotation);
      await annotation.waitFor({state:'hidden'});
      text=await choose();
      await press(button('复制原文'));
      assert.equal(await page.evaluate(()=>window.copiedExcerpt),text);
      await press(button(translation));
      if(mode==='english')await page.getByRole('heading',{name:text.toLowerCase(),exact:true}).waitFor();
      if(mode==='chinese')assert.equal(await page.locator('#zh-lexical-term').inputValue(),text);
      if(mode==='research'){
        await button('翻译选文',page).waitFor();
        assert.equal(await page.locator('.research-selected blockquote:visible').innerText(),text);
      }
      await close();
      if(mode==='english'){
        text=await choose(true);
        await press(button(translation));
        assert.equal(await page.locator('.selected-quote:visible').first().innerText(),text);
        await close();
      }
      text=await choose();
      await press(button('深度解读'));
      const quote=mode==='research'?page.locator('.research-selected blockquote:visible'):page.getByLabel('解读选文').locator('blockquote');
      assert.equal(await quote.innerText(),text);
      assert.equal(await page.locator('.summary-mode-choices:visible').getByRole('button',{name:'深度解读',exact:true}).getAttribute('aria-pressed'),'true');
      await close();
      text=await choose();
      await press(button('围绕选文提问'));
      assert.equal(await page.getByLabel('引用原文内容',{exact:true}).innerText(),text);
      if(mode==='research'&&!mobile){
        const draft=page.locator('#research-question');
        await draft.fill('保留当前问题草稿');
        const next=await choose(true,1);
        assert.notEqual(next,text);
        assert.equal(await page.getByRole('tab',{name:'问答',exact:true}).getAttribute('aria-selected'),'true');
        assert.equal(await page.getByLabel('待引用原文内容',{exact:true}).innerText(),next);
        await press(button('更换引用',page.getByLabel('待引用选文',{exact:true})));
        assert.equal(await page.getByLabel('引用原文内容',{exact:true}).innerText(),next);
        assert.equal(await draft.inputValue(),'保留当前问题草稿');
      }
      assert.deepEqual(errors,[]);
      console.log('PASS '+(mobile?'phone 320px':'desktop')+' '+mode+' selection layout, colors, annotation, copy, translation, depth and question citation');
    }catch(error){
      await page.screenshot({path:path.join(output,'failure.png')});
      throw new Error((mobile?'phone':'desktop')+' '+mode+' '+error.message,{cause:error});
    }finally{await context.close();}
  }
}finally{await browser.close();}
