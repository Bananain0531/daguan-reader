// Requires the isolated phone preview, no network providers or user data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||
  'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
const origin=process.env.TRANSIGHT_RESEARCH_PHONE_ORIGIN||'http://127.0.0.1:1431';
const output=path.resolve(import.meta.dirname,'../test-results/research-phone');
fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:2});
const page=await context.newPage();
const session=await context.newCDPSession(page);
const errors=[],external=[],checks=[];
page.on('pageerror',error=>errors.push(error.message));
page.on('request',request=>{
  const url=new URL(request.url());
  if(/^https?:$/.test(url.protocol)&&url.origin!==origin)external.push(url.href);
});
const named=(name)=>page.getByRole('button',{name,exact:true});
const touch=(type,...points)=>session.send('Input.dispatchTouchEvent',{
  type,touchPoints:points.map(([x,y],id)=>({x,y,id})),
});
const rendered=(selector,number)=>page.waitForFunction(({selector,number})=>{
  const host=document.querySelector(selector);
  return host?.querySelector('canvas')?.dataset.renderedPage===String(number)&&host.getAttribute('aria-busy')==='false';
},{selector,number});
const tap=async name=>named(name).tap();
function check(label){checks.push(label);console.log('PASS',label);}

try{
  await page.goto(origin+'/?layout=phone&reader=research');
  await rendered('.rpv-page',1);
  assert(await page.locator('.rpv-original-pane').isVisible());
  assert.equal(await page.locator('.rpv-comparison-pane:visible').count(),0);
  for(const width of [320,360,390,430]){
    await page.setViewportSize({width,height:844});
    await rendered('.rpv-page',1);
    assert.equal(await page.getByRole('button',{name:'跨页选择',exact:true}).count(),0);
    const metrics=await page.evaluate(()=>{
      const viewport=document.querySelector('.rpv-original-viewport');
      const bounds=viewport.getBoundingClientRect();
      return {right:bounds.right,width:innerWidth,height:bounds.height,doc:document.documentElement.scrollWidth};
    });
    assert(metrics.right<=metrics.width+1&&metrics.doc<=metrics.width+1);
    assert(metrics.height>540);
    assert.equal(await named('阅读笔记').count(),0);
    for(const name of ['章节目录','AI 助读','翻译','更多阅读操作']){
      const hit=await named(name).boundingBox();
      assert(hit&&hit.width>=44&&hit.height>=44&&hit.x>=0&&hit.x+hit.width<=width+1,name);
    }
  }
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:path.join(output,'portrait-original.png')});
  check('Single-window reading and 44px toolbar actions from 320 to 430 CSS pixels');

  await tap('译本');
  await rendered('.rpv-translated-page',1);
  await tap('中文译本下一页');
  await rendered('.rpv-translated-page',2);
  await tap('原文');
  await rendered('.rpv-page',1);
  await tap('论文下一页');
  await rendered('.rpv-page',2);
  await tap('论文下一页');
  await rendered('.rpv-page',3);
  await tap('译本');
  await rendered('.rpv-translated-page',2);
  await tap('对照');
  await rendered('.rpv-translated-page',2);
  await rendered('.rpv-page',3);
  check('Original and translated single views retain independent pages in comparison');

  const divider=page.getByRole('separator',{name:'调整双文档高度',exact:true});
  await divider.waitFor();
  const compare=await page.locator('.rpv-comparison-pane').boundingBox();
  const original=await page.locator('.rpv-original-pane').boundingBox();
  assert(compare.y+compare.height<=original.y);
  const bar=await divider.boundingBox();
  const center=[bar.x+bar.width/2,bar.y+bar.height/2];
  await touch('touchStart',center);
  for(let dy=12;dy<=60;dy+=12)await touch('touchMove',[center[0],center[1]+dy]);
  await touch('touchEnd');
  await page.waitForFunction(height=>document.querySelector('.rpv-comparison-pane').clientHeight>=height+35,compare.height);
  await page.screenshot({path:path.join(output,'portrait-comparison.png')});
  check('Portrait comparison is stacked and supports real touch divider dragging');

  await page.setViewportSize({width:844,height:390});
  await page.getByRole('separator',{name:'调整双文档宽度',exact:true}).waitFor();
  await rendered('.rpv-page',3);
  await rendered('.rpv-translated-page',2);
  const landscape=await page.locator('.rpv-original-pane').boundingBox();
  assert(landscape.x>350&&landscape.height>230);
  await page.screenshot({path:path.join(output,'landscape-comparison.png')});
  check('Rotating to landscape keeps each page and switches to side-by-side');

  await page.setViewportSize({width:390,height:844});
  await divider.waitFor();
  await rendered('.rpv-page',3);
  await rendered('.rpv-translated-page',2);
  // Let Chromium's emulated touch recognizer settle after the CDP drag and rotation.
  // DOM/layout readiness alone does not ensure that it will synthesize the next tap's click.
  await page.waitForTimeout(500);
  await tap('左右并排');
  const widthDivider=page.getByRole('separator',{name:'调整双文档宽度',exact:true});
  await widthDivider.waitFor();
  assert.equal(await named('左右并排').getAttribute('aria-pressed'),'true');
  assert.equal(await named('上下排列').getAttribute('aria-pressed'),'false');
  await rendered('.rpv-page',3);
  await rendered('.rpv-translated-page',2);
  const leftPane=await page.locator('.rpv-comparison-pane').boundingBox();
  const rightPane=await page.locator('.rpv-original-pane').boundingBox();
  assert(leftPane.x+leftPane.width<=rightPane.x && Math.abs(leftPane.y-rightPane.y)<2);
  assert(rightPane.x+rightPane.width<=391);
  const widthBar=await widthDivider.boundingBox();
  const widthCenter=[widthBar.x+widthBar.width/2,widthBar.y+widthBar.height/2];
  await touch('touchStart',widthCenter);
  for(let dx=8;dx<=32;dx+=8)await touch('touchMove',[widthCenter[0]+dx,widthCenter[1]]);
  await touch('touchEnd');
  await page.waitForFunction(width=>document.querySelector('.rpv-comparison-pane').clientWidth>=width+18,leftPane.width);
  await page.screenshot({path:path.join(output,'portrait-side-by-side.png')});
  await page.setViewportSize({width:360,height:844});
  await rendered('.rpv-page',3);
  await rendered('.rpv-translated-page',2);
  await tap('论文上一页');
  await rendered('.rpv-page',2);
  await tap('中文译本下一页');
  await rendered('.rpv-translated-page',3);
  await tap('论文下一页');
  await rendered('.rpv-page',3);
  await tap('中文译本上一页');
  await rendered('.rpv-translated-page',2);
  check('Each narrow pane can still turn pages independently at 360 CSS pixels');
  check('Explicit side-by-side comparison fits the portrait screen, retains both pages and supports horizontal touch resizing');

  await page.setViewportSize({width:844,height:390});
  await tap('上下排列');
  await divider.waitFor();
  assert.equal(await named('上下排列').getAttribute('aria-pressed'),'true');
  assert.equal(await named('左右并排').getAttribute('aria-pressed'),'false');
  const topPane=await page.locator('.rpv-comparison-pane').boundingBox();
  const bottomPane=await page.locator('.rpv-original-pane').boundingBox();
  assert(topPane.y+topPane.height<=bottomPane.y && Math.abs(topPane.x-bottomPane.x)<2);
  await rendered('.rpv-page',3);
  await rendered('.rpv-translated-page',2);
  check('Explicit stacked comparison stays available in landscape with the same independent pages');

  await tap('原文');
  await page.setViewportSize({width:390,height:844});
  await rendered('.rpv-page',3);
  const viewport=await page.locator('.rpv-original-viewport').boundingBox();
  const mid=viewport.x+viewport.width/2,y=viewport.y+viewport.height/2;
  const zoom=named('论文缩放设置');
  const previous=Number((await zoom.textContent()).replace('%',''));
  await touch('touchStart',[mid-25,y],[mid+25,y]);
  for(let dx=35;dx<=95;dx+=15)await touch('touchMove',[mid-dx,y],[mid+dx,y]);
  await touch('touchEnd');
  await page.waitForFunction(previous=>Number(document.querySelector('.rpv-original-pane .rpv-mobile-zoom-trigger')?.textContent.replace('%',''))>previous+10,previous);
  const slider=page.getByRole('slider',{name:'英文原版横向滚动条',exact:true});
  const track=await slider.boundingBox();
  await slider.tap({position:{x:Math.floor(track.width*.8),y:Math.floor(track.height/2)}});
  await page.waitForFunction(()=>document.querySelector('.rpv-original-viewport').scrollLeft>20);
  await tap('译本');
  await rendered('.rpv-translated-page',2);
  await tap('原文');
  await rendered('.rpv-page',3);
  await page.waitForFunction(()=>document.querySelector('.rpv-original-viewport').scrollLeft>20);
  check('Pinch zoom and touch slider pan the original; changing views keeps its horizontal position');

  await zoom.tap();
  await tap('论文适应宽度');
  await zoom.tap();
  await rendered('.rpv-page',3);
  await page.setViewportSize({width:320,height:844});
  await rendered('.rpv-page',3);
  const touchWord=async()=> {
    const point=await page.waitForFunction(()=>{
      for(const word of document.querySelectorAll('.rpv-original-pane .rpv-page[aria-busy=false] .rpv-text-layer span')){
        const bounds=word.getBoundingClientRect();
        if(!word.textContent.trim()||getComputedStyle(word).visibility==='hidden'||!bounds.width||!bounds.height)continue;
        return {x:bounds.x+Math.min(14,bounds.width/3),y:bounds.y+bounds.height/2,end:bounds.x+bounds.width*.9};
      }
    });
    return point.jsonValue();
  };
  const selectedText=()=>page.evaluate(()=>window.getSelection()?.toString().trim()||'');
  const quick=await touchWord();
  await touch('touchStart',[quick.x,quick.y]);
  await touch('touchMove',[quick.x+25,quick.y+15]);
  await page.waitForTimeout(600);
  await touch('touchEnd');
  assert.equal(await selectedText(),'','Moving across text before the hold threshold does not select it');
  const pressWord=async(extend=false)=>{
    const point=await touchWord();
    const viewport=page.locator('.rpv-original-viewport');
    const before=await viewport.evaluate(el=>[el.scrollLeft,el.scrollTop]);
    await touch('touchStart',[point.x,point.y]);
    await page.waitForTimeout(750);
    if(extend){
      const word=await selectedText();
      assert(word.length>0,'A stationary hold selects a word before dragging');
      await touch('touchMove',[point.end,point.y]);
      assert((await selectedText()).length>word.length,'Dragging after the hold extends the original selection');
      assert.deepEqual(await viewport.evaluate(el=>[el.scrollLeft,el.scrollTop]),before);
    }
    await touch('touchEnd');
  };
  await pressWord(true);
  check('A quick drag across text does not select it; hold-and-drag extends selection without panning');
  await named('翻译 / 解析').waitFor({timeout:3500});
  const selectionMenu=page.getByRole('toolbar',{name:'科研选文操作'});
  const selectionLayout=await selectionMenu.evaluate(menu=>{
    const bounds=menu.getBoundingClientRect(), strip=menu.querySelector('.reader-selection-scroll');
    const buttons=[...strip.querySelectorAll('button')].map(button=>button.getBoundingClientRect());
    const range=getSelection().getRangeAt(0);
    return {
      fits:bounds.left>=0&&bounds.right<=innerWidth&&bounds.top>=0&&bounds.bottom<=innerHeight,
      singleRow:buttons.every(button=>Math.abs(button.y-buttons[0].y)<1&&button.height>=44),
      scrolls:strip.scrollWidth>strip.clientWidth,
      clear:[...range.getClientRects()].every(rect=>
        rect.right<=bounds.left||rect.left>=bounds.right||rect.bottom<=bounds.top||rect.top>=bounds.bottom),
    };
  });
  assert.ok(Object.values(selectionLayout).every(Boolean),JSON.stringify(selectionLayout));
  await page.screenshot({path:path.join(output,'selection-320.png')});
  await selectionMenu.getByRole('button',{name:'跨页选择',exact:true}).tap();
  await tap('论文上一页');
  await rendered('.rpv-page',2);
  await pressWord();
  await tap('加入选文');
  await tap('结束接续');
  await tap('划线');
  await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'绿色',exact:true}).tap();
  const savedGreen=page.locator('.rpv-saved-highlights i[data-color="green"]').first();
  await savedGreen.waitFor();
  const highlight=await savedGreen.getAttribute('data-highlight-id');
  const annotation=page.getByRole('dialog',{name:'划线批注'});
  await annotation.getByRole('button',{name:'保存批注'}).tap();
  await annotation.waitFor({state:'hidden'});
  await tap('论文下一页');
  await rendered('.rpv-page',3);
  await page.locator('.rpv-saved-highlights i[data-color="green"][data-highlight-id="'+highlight+'"]').first().waitFor();
  check('At 320px a long press starts a two-page highlight that persists in the chosen color');
  await page.setViewportSize({width:390,height:844});
  await rendered('.rpv-page',3);

  await page.getByRole('button',{name:/^翻译任务|^翻译待处理/}).tap();
  const task=page.getByRole('dialog',{name:'全文翻译任务'});
  assert(await task.getByRole('button',{name:'重新校验图表',exact:true}).isEnabled());
  assert(await task.getByRole('button',{name:'继续翻译',exact:true}).isEnabled());
  assert.equal(await task.getByRole('button',{name:'原位双语',exact:true}).count(),0);
  const exported=page.waitForEvent('download');
  await task.getByRole('button',{name:'导出中英对照译文',exact:true}).tap();
  assert.match((await exported).suggestedFilename(),/_中英对照\.md$/);
  await task.locator('[data-slot=sheet-close]').tap();
  assert(await page.getByRole('group',{name:'页面翻译显示方式'}).isVisible());
  await tap('更多阅读操作');
  await tap('笔记与书签');
  await tap('写笔记');
  await page.getByRole('textbox',{name:'科研阅读笔记'}).fill('手机科研笔记验收');
  await tap('保存笔记');
  await page.getByText('手机科研笔记验收',{exact:true}).waitFor();
  await tap('全屏显示笔记');
  assert(await page.locator('.research-phone-assistant.is-expanded').isVisible());
  await tap('收起阅读记录');
  await rendered('.rpv-page',3);
  check('Translation tasks stay accessible, and the expandable assistant saves notes without changing pages');

  await tap('对照');
  await rendered('.rpv-translated-page',2);
  const splitBefore=Number(await page.getByRole('separator').getAttribute('aria-valuenow'));
  assert(splitBefore>50);
  const translatedZoom=named('中文译本缩放设置');
  await translatedZoom.tap();
  await tap('放大中文译本');
  await tap('放大中文译本');
  await translatedZoom.tap();
  await rendered('.rpv-translated-page',2);
  const scaleBefore=await translatedZoom.textContent();
  const translatedViewport=page.locator('.rpv-comparison-viewport');
  await translatedViewport.evaluate(element=>{element.scrollTop=120;element.scrollLeft=65;});
  await page.waitForFunction(()=>Object.keys(localStorage).some(key=>{
    if(!key.startsWith('transight-research-phone:')||!key.endsWith('"translation"]'))return false;
    const state=JSON.parse(localStorage.getItem(key));
    return state.page===2&&state.top>.05&&state.left>.05;
  }));
  const positionBefore=await translatedViewport.evaluate(element=>[element.scrollTop,element.scrollLeft]);
  // Re-run the isolated preview entry with the same persistent browser context.
  await page.evaluate(()=>history.replaceState(history.state,'','/?layout=phone&reader=research'));
  await page.reload();
  await rendered('.rpv-translated-page',2);
  await rendered('.rpv-page',3);
  assert.equal(Number(await page.getByRole('separator').getAttribute('aria-valuenow')),splitBefore);
  assert.equal(await translatedZoom.textContent(),scaleBefore);
  await page.waitForFunction(position=>{
    const viewport=document.querySelector('.rpv-comparison-viewport');
    return viewport&&Math.abs(viewport.scrollTop-position[0])<4&&Math.abs(viewport.scrollLeft-position[1])<4;
  },positionBefore);
  check('Reload restores the device comparison choice, split size and independent translated page, zoom and scroll');
  await page.setViewportSize({width:844,height:390});
  await divider.waitFor();
  assert.equal(await named('上下排列').getAttribute('aria-pressed'),'true');
  await page.setViewportSize({width:390,height:844});
  await rendered('.rpv-page',3);
  check('Reload keeps the chosen stacked layout even after rotation');

  // CDP dispatches actual two-touch browser input rather than calling the handler.
  const pinchPanes=[
    {viewport:'.rpv-original-viewport',host:'.rpv-page',page:3,button:named('论文缩放设置')},
    {viewport:'.rpv-comparison-viewport',host:'.rpv-translated-page',page:2,button:named('中文译本缩放设置')},
  ];
  const readScale=async pane=>Number((await pane.button.textContent()).replace('%',''));
  async function pinchPane(pane, other, factor) {
    const viewport=page.locator(pane.viewport);
    const bounds=await viewport.boundingBox();
    const x=bounds.x+bounds.width/2,y=bounds.y+Math.min(80,bounds.height/3);
    const radius=20;
    const scale=await readScale(pane),otherScale=await readScale(other);
    const visualScale=await page.evaluate(()=>visualViewport.scale);
    await touch('touchStart',[x-radius,y],[x+radius,y]);
    await touch('touchMove',[x-radius*factor,y],[x+radius*factor,y]);
    const paper=viewport.locator('.rpv-paper-wrap');
    await page.waitForFunction(({selector,factor})=>{
      const zoom=Number(document.querySelector(selector+' .rpv-paper-wrap').style.getPropertyValue('--research-preview-scale'));
      return factor>1?zoom>1.15:zoom>0&&zoom<.85;
    },{selector:pane.viewport,factor});
    assert.equal(await readScale(pane),scale,'The temporary preview does not rerender the PDF');
    await touch('touchEnd');
    await page.waitForFunction(({selector,scale,factor})=>{
      const next=Number(document.querySelector(selector).closest('.rpv-document-pane').querySelector('.rpv-mobile-zoom-trigger').textContent.replace('%',''));
      return factor>1?next>scale+5:next<scale-5;
    },{selector:pane.viewport,scale,factor});
    await rendered(pane.host,pane.page);
    assert.equal(await paper.evaluate(element=>element.style.getPropertyValue('--research-preview-scale')),'');
    assert.equal(await readScale(other),otherScale,'Pinch only changes the targeted document');
    assert.equal(await page.evaluate(()=>visualViewport.scale),visualScale,'Pinch does not zoom the app shell');
  }
  await rendered('.rpv-translated-page',2);
  await pinchPane(pinchPanes[0],pinchPanes[1],.65);
  await pinchPane(pinchPanes[1],pinchPanes[0],1.5);
  check('In stacked comparison, a two-finger pinch changes only its target and previews before redrawing');
  await tap('左右并排');
  await widthDivider.waitFor();
  await rendered('.rpv-page',3);
  await rendered('.rpv-translated-page',2);
  await pinchPane(pinchPanes[0],pinchPanes[1],1.5);
  await pinchPane(pinchPanes[1],pinchPanes[0],.65);
  const sideBySideScales=await Promise.all(pinchPanes.map(readScale));
  const pair=await Promise.all(pinchPanes.map(async pane=>{
    const box=await page.locator(pane.viewport).boundingBox();
    return [box.x+box.width/2,box.y+45];
  }));
  await touch('touchStart',...pair);
  await touch('touchMove',[pair[0][0]+24,pair[0][1]],[pair[1][0]-24,pair[1][1]]);
  assert.equal(await page.locator('[data-pinch-zoom]').count(),0);
  await touch('touchEnd');
  assert.deepEqual(await Promise.all(pinchPanes.map(readScale)),sideBySideScales);
  check('Side-by-side panes pinch independently and a finger in each pane does not zoom either');

  const offset=selector=>page.locator(selector).evaluate(el=>[el.scrollLeft,el.scrollTop]);
  for(const pane of pinchPanes){
    await pane.button.tap();
    const plus=pane.viewport.includes('original')?'放大论文':'放大中文译本';
    for(let scale=await readScale(pane);scale<130;scale=await readScale(pane)){
      // The zoom popover enters with a bounded transform; tap its settled target.
      await page.waitForFunction(()=>document.getAnimations().every(animation=>animation.playState!=='running'));
      await tap(plus);
      await page.waitForFunction(({selector,scale})=>Number(document.querySelector(selector).closest('.rpv-document-pane').querySelector('.rpv-mobile-zoom-trigger').textContent.replace('%',''))>scale,{selector:pane.viewport,scale});
      await rendered(pane.host,pane.page);
      assert(await readScale(pane)>scale,'The test must have room to pan along both axes');
    }
    await pane.button.tap();
  }
  for(const layout of ['左右并排','上下排列']){
    await tap(layout);
    await rendered('.rpv-page',3);
    await rendered('.rpv-translated-page',2);
    for(const [index,pane] of pinchPanes.entries()){
      const other=pinchPanes[1-index];
      const view=page.locator(pane.viewport);
      await view.evaluate(el=>el.scrollTo(0,0));
      await page.waitForFunction(selector=>{
        const el=document.querySelector(selector);
        return el.scrollLeft===0&&el.scrollTop===0;
      },pane.viewport);
      const bounds=await view.boundingBox();
      const x=bounds.x+bounds.width*.68,y=bounds.y+bounds.height*.58;
      const otherBefore=await offset(other.viewport);
      await touch('touchStart',[x,y]);
      for(let d=12;d<=60;d+=12)await touch('touchMove',[x-d,y-d]);
      await touch('touchEnd');
      await page.waitForFunction(selector=>{
        const el=document.querySelector(selector);
        return el.scrollLeft>=45&&el.scrollTop>=45;
      },pane.viewport);
      assert.deepEqual(await offset(other.viewport),otherBefore,'Moving one document must leave the other fixed');
    }
  }
  check('A single diagonal touch pans both axes in either document in stacked and side-by-side layouts');

  await page.evaluate(()=>window.getSelection()?.removeAllRanges());
  await page.locator('.rpv-comparison-viewport .rpv-page-translation-region').first().tap();
  await page.getByRole('dialog',{name:'当前译段中英对照',exact:true}).waitFor();
  await tap('关闭译段对照');

  for(const removed of ['更多科研阅读工具','框选识别','框选图表']) assert.equal(await named(removed).count(),0);
  const originalViewport=page.locator('.rpv-original-viewport');
  const beforeSearch=await originalViewport.boundingBox();
  await tap('章节目录');
  await page.getByRole('tab',{name:'搜索',exact:true}).tap();
  await page.getByRole('search',{name:'论文原文搜索'}).waitFor();
  assert.deepEqual(await originalViewport.boundingBox(), beforeSearch);
  await page.screenshot({path:path.join(output,'phone-search.png')});
  await tap('关闭目录');
  await tap('翻译');await tap('翻译本页');
  await rendered('.rpv-translated-page',3);
  assert.equal(await named('译本').getAttribute('aria-pressed'),'true');
  check('Translated paragraphs open on tap, search floats above the page, translation scopes share an entry');

  await page.evaluate(()=>{
    const keys=Object.keys(localStorage).filter(key=>key.startsWith('transight-research-phone:'));
    const layoutKey=keys.find(key=>key.endsWith('"layout"]'));
    const translatedKey=keys.find(key=>key.endsWith('"translation"]'));
    localStorage.setItem(layoutKey,JSON.stringify({...JSON.parse(localStorage.getItem(layoutKey)),open:true,mode:'bilingual'}));
    localStorage.setItem(translatedKey,JSON.stringify({...JSON.parse(localStorage.getItem(translatedKey)),page:1}));
    history.replaceState(history.state,'','/?layout=phone&reader=research');
  });
  await page.reload();await rendered('.rpv-translated-page',3);
  assert.equal(await named('译本').getAttribute('aria-pressed'),'true');
  check('An older inline bilingual session restores the current paper page in the translated view');

  await tap('原文');
  await tap('论文上一页');
  await rendered('.rpv-page',2);
  await tap('返回文献库');
  await tap('记录');
  await page.locator('[data-record-view=books] .records-book-toggle').filter({hasText:'双文档独立阅读'}).tap();
  await page.getByRole('button',{name:/手机科研笔记验收/}).tap();
  await tap('查看原文');
  await rendered('.rpv-page',3);
  await named('更多阅读操作').waitFor({timeout:5000});
  assert.equal(await page.locator('#root').getAttribute('aria-hidden'),null);
  check('Research note opens its original PDF page and the reader toolbar remains accessible');

  // Record navigation returns to its source list before reopening the library.
  await tap('返回阅读记录');
  await tap('书库');
  // The migration fixture's second paper has a sparse v1 session with only a text draft.
  await page.locator('.research-shelf-open').filter({hasText:'Synthetic'}).tap();
  await rendered('.rpv-page',1);
  await tap('更多阅读操作');
  await tap('笔记与书签');
  await page.getByText('research note',{exact:true}).waitFor();
  await tap('继续草稿');
  assert.equal(await page.getByRole('textbox',{name:'科研阅读笔记'}).inputValue(),'draft');
  check('Imported v1 sparse PDF session opens, restores its note draft and keeps saved notes');

  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status:'PASS',checks,errors,external},null,2));
 }catch(error){fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status:'FAIL',checks,errors,external,error:String(error),body:await page.locator('body').innerText()},null,2));await page.screenshot({path:path.join(output,'failure.png')});throw error;}finally{await browser.close();}
