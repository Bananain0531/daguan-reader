import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchFiguresSample,researchScanSample} from './preview/research-figures-sample.mjs';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const screenshots=path.resolve(app,'test-results/research-question-figures');
await mkdir(screenshots,{recursive:true});
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
// The app's actual research client still validates and assembles each request.
// Replace only the dispatch into the paid provider in this isolated Vite server.
const provider={
  name:'synthetic-research-preparation-provider',enforce:'pre',
  transform(code,id) {
    if(!id.replaceAll('\\','/').endsWith('/local-assist/transport.ts')) return;
    const marker='const task = String(payload.task);';
    assert.ok(code.includes(marker));
    return code.replace(marker, marker + `
      if(task==='research-translation'||(task==='research-identity'&&payload.kind==='translation')){
        const {dispatchAssist}=await import('./dispatch');
        return dispatchAssist(payload,workspace,{
          model:'deepseek-flash', revision:'synthetic-translation',
          request:async body=>{
            const {blocks}=JSON.parse(body.prompt);
            window.translatedBlocks.push(...blocks);
            const translations=blocks.map(block=>({id:block.id,translation:'合成译文，第'+block.page+'页第'+(block.index+1)+'段。'}));
            return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({translations})}}]});
          }
        },init.signal);
      }
      if (task === 'research' && ['translate','explain'].includes(payload.input.action)) {
        window.researchCalls.push({task,input:payload.input});
        const {dispatchAssist}=await import('./dispatch');
        return dispatchAssist(payload,workspace,{
          model:'deepseek-flash',
          request:async body=>{
            const prompt=JSON.parse(body.prompt);
            window.selectionPrompts.push(prompt);
            const result={title:'合成选文结果',answer:prompt.action==='translate'?'译文已验证':'解读已验证',sections:[],citedPages:prompt.allowedPages};
            return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]});
          }
        },init.signal);
      }
      if(task.startsWith('research')) return window.syntheticResearchProvider(payload);
    `);
  },
};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(app,'node_modules/.vite-research-preparation-test'),plugins:[provider],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try {
  await server.listen();
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({channel:'msedge',executablePath:process.env.EDGE_EXECUTABLE});
  for(const mobile of [false,true]) {
    const context=await browser.newContext({viewport:{width:mobile?390:1440,height:850},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[],external=[];
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(/^https?:$/.test(url.protocol)&&url.origin!==origin) {external.push(url.href);return route.abort();}
      return route.continue();
    });
    await page.addInitScript(()=>{
      window.balanceInvalidations=0;
      window.addEventListener('transight-ai-preparation-settled',()=>{window.balanceInvalidations++;});
      window.researchCalls=[];
      window.selectionPrompts=[];
      window.translatedBlocks=[];
      window.syntheticResearchProvider=({task,input})=>{
        window.researchCalls.push({task,input});
        if(task==='research-figure-detection') {
          if(window.failFigurePage===input.page) {
            window.failFigurePage=0;
            return Response.json({error:'视觉接口暂不可用（本地模拟）'},{status:503});
          }
          const figure=(kind,label,caption,x,y,width,height)=>({kind,label,caption,region:{x,y,width,height}});
          const figures=/Scan/.test(input.title)
            ? [figure('figure','Figure 1','Two bars in the scanned chart.',.10,.16,.80,.69)]
            : input.page===1
              ? [figure('figure','Fig. 1','Response in treated cells after twelve hours.',.08,.20,.25,.21),
                 figure('figure','Figure 2','Untreated cells.',.57,.20,.24,.21)]
              : input.page===2?[figure('table','Table 1','Treatment estimates.',.06,.11,.44,.12)]:[];
          return Response.json({page:input.page,summary:'Joint text and visual observation '+input.page,
            hasVisuals:figures.length>0,figures});
        }
        if (task==='research' && input.action==='overview' && window.failOverview) {
          window.failOverview=false;
          return Response.json({error:'汇总暂时失败（本地模拟）'},{status:503});
        }
        if(input?.question==='延迟返回的第一会话问题')return new Promise(resolve=>{
          window.releaseChat=()=>resolve(Response.json({result:{title:'独立的延迟回答',answer:'只属于第一会话的结果',sections:[],citedPages:[],scope:'模拟'}}));
        });
        const title=task==='research'?'合成论文导读':'所选图表的合成解读';
        if(task==='research'||task==='research-vision') return Response.json({result:{title,answer:'本机测试用的离线回答。',
          sections:[{heading:'研究发现',content:'合成实验观察。',pages:[1]}],citedPages:[1],scope:'合成资料'}});
        if(task==='research-identity') return Response.json({cacheKey:'synthetic-research',model:'synthetic'});
        if(task==='research-document') return Response.json({cacheKey:'synthetic-research',pages:input.sources.map(source=>({
          page:source.page,summary:'合成页面观察',hasVisuals:true,
        }))});
        throw Error('Unexpected synthetic provider task '+task);
      };
    });
    await page.goto(origin);
    await page.getByRole('heading',{name:'选择资料保存文件夹'}).waitFor();
    const books=await page.evaluate(async({reader,data,scan})=>{
      const base='/@fs/'+reader+'/lib/';
      const {importResearchPaper,updateResearchPaper}=await import(base+'research-storage.ts');
      const {useBrowserLibrary}=await import(base+'local-data/disk-library.ts');
      const owner='synthetic-research-guide-'+crypto.randomUUID();
      const file=(data,name)=>new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],name,{type:'application/pdf'});
      const crossFile=new File([file(data,'base.pdf'),'\n% shelf fixture'], '跨架验证.pdf',{type:'application/pdf'});
      const cross=(await importResearchPaper(owner,crossFile)).id;
      for (const mode of ['english','chinese']) {
        const {saveLocalBook}=await import(base+'local-data/library.ts');
        const {saveLocalChineseBook}=await import(base+'local-data/chinese.ts');
        const title=mode==='english'?'English shelf sample':'中文书架样本';
        const sample={id:mode+'-fixture',title,author:'Synthetic',format:'TXT',chapters:[{id:'chapter-1',title:'First',paragraphs:['A synthetic local chapter.']}]};
        await (mode==='english'?saveLocalBook:saveLocalChineseBook)(owner,sample,new Blob(['Synthetic']));
      }
      const scanId=scan?(await importResearchPaper(owner,file(scan,'Scan only.pdf'))).id:null;
      const paper=await importResearchPaper(owner,file(data,'Research figures.pdf'));
      if(scan) await updateResearchPaper(owner,paper.id,{pageCount:3,page:3,zoom:1.25,relativeTop:0});
      sessionStorage.setItem('research-guide-fixture',JSON.stringify({owner,id:paper.id}));
      useBrowserLibrary(owner);
      return {id:paper.id,scanId,cross};
    },{reader,data:researchFiguresSample(),scan:mobile?null:researchScanSample(true)});
    const button=(name,el=page)=>el.getByRole('button',{name,exact:typeof name==='string'}).filter({visible:true});
    const start=button('AI 深度预处理');
    async function selectProse(text) {
      return page.locator('.rpv-text-layer span').filter({hasText:text}).first().evaluate(span=>{
        const range=document.createRange();range.selectNodeContents(span);
        const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
        return selection.toString();
      });
    }
    const sheet=page.getByRole('dialog',{name:'AI 深度预处理'});
    const shelves=sheet.getByRole('combobox',{name:'预处理书架'});
    const selectPaper=sheet.getByRole('combobox',{name:'选择文献'});
    const estimate=sheet.getByLabel('本次预处理估算');
    async function estimatedTokens() {
      await estimate.waitFor();
      const value=await estimate.locator('dd').first().innerText();
      assert.match(await estimate.locator('dd').last().innerText(), /¥[0-9]/);
      return Number(value.replace(/[^0-9]/g,''));
    }
    const choosePaper=name=>selectPaper.selectOption({label:name});
    const textBooks=sheet.getByRole('combobox',{name:'预处理书籍'});
    async function onlyTextBook(mode) {
      await page.waitForFunction(mode=>document.querySelector('[aria-label="预处理书籍"]')?.value===mode+':'+mode+'-fixture',mode);
      assert.deepEqual(await textBooks.locator('option').allTextContents(),[mode==='english'?'English shelf sample':'中文书架样本']);
      assert.equal(await shelves.count(),0);assert.equal(await selectPaper.count(),0);
    }
    if(mobile) {
      for(const mode of ['english','chinese']) {
        if(mode==='chinese') await page.getByRole('link',{name:'中文阅读',exact:true}).filter({visible:true}).click();
        await start.click();await onlyTextBook(mode);
        await page.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});
        await page.locator('.reading-shelf-open').filter({hasText:mode==='english'?'English shelf sample':'中文书架样本'}).click();
        await button('打开 AI 助读').click();
        await start.click();await onlyTextBook(mode);
        await page.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});
        const closeAssistant=button(mode==='english'?'收起阅读助手':'关闭AI助手');
        if(await closeAssistant.isVisible()) await closeAssistant.click();
        await button('返回书架').click();
      }
    } else {
      await start.click();
      assert.equal(await shelves.inputValue(),'english');
      await shelves.selectOption('research');await choosePaper('跨架验证');
      const routeBefore=new URL(page.url()).pathname;
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='开始预处理'&&!b.disabled));
      await page.screenshot({path:path.join(screenshots,'desktop-cross-shelf.png')});
      await button('开始预处理',sheet).click();
      await sheet.getByRole('status').filter({hasText:'图文预处理已完成'}).waitFor();
      assert.equal(new URL(page.url()).pathname,routeBefore);
      assert.equal(await sheet.getByLabel('预处理范围').count(),0);
      assert.equal(await page.evaluate(()=>window.researchCalls.filter(row=>row.task==='research-figure-detection'&&row.input.title==='跨架验证').length),3);
      await page.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});
      await page.evaluate(()=>{window.researchCalls=[];});
    }
    await page.getByRole('link',{name:'科研阅读',exact:true}).filter({visible:true}).click();
    await page.locator('.research-shelf-open:visible').first().waitFor();
    await start.click();
    if(mobile) {
      assert.equal(await shelves.count(),0);assert.equal(await textBooks.count(),0);
    } else {
      assert.equal(await shelves.inputValue(),'research');
      await shelves.selectOption('chinese');
      await textBooks.getByRole('option',{name:'中文书架样本'}).waitFor({state:'attached'});
      assert.equal(await button('开始预处理',sheet).count(),0);
      await shelves.selectOption('research');
    }
    await choosePaper('Research figures');
    if(mobile) {await estimate.waitFor();await page.screenshot({path:path.join(screenshots,'phone-current-shelf.png')});}
    const position=()=>page.evaluate(async reader=>{
      const {owner,id}=JSON.parse(sessionStorage.getItem('research-guide-fixture'));
      const {getResearchPaper}=await import('/@fs/'+reader+'/lib/research-storage.ts');
      const {page,zoom,relativeTop}=await getResearchPaper(owner,id);
      return {page,zoom,relativeTop};
    },reader);
    const stored=(paperId=books.id)=>page.evaluate(async ({reader,paperId})=>{
      const {owner}=JSON.parse(sessionStorage.getItem('research-guide-fixture'));
      const {loadResearchGuide}=await import('/@fs/'+reader+'/lib/research-guide-client.ts');
      return loadResearchGuide(owner,paperId);
    },{reader,paperId});
    if(books.scanId) {
      await choosePaper('Scan only');
      await button('开始预处理',sheet).click();
      await button('去提问',sheet).waitFor();
      const scan=await stored(books.scanId);
      assert.ok(scan,await sheet.innerText());
      assert.equal(scan.figures.length,1);
      assert.equal(scan.figures[0].kind,'figure');
      assert.match(scan.figures[0].caption,/scanned chart/);
      assert.deepEqual(scan.scannedPages,[1]);
      assert.equal(scan.overviewIncludesPageEvidence,true);
      assert.deepEqual(scan.pageEvidence.map(item=>item.page),[1]);
      const scanDetections=await page.evaluate(()=>window.researchCalls.filter(c=>c.task==='research-figure-detection'));
      assert.equal(scanDetections.length,1);
      assert.ok(scanDetections[0].input.image.dataUrl.length>100);
      const scanOverview=await page.evaluate(()=>window.researchCalls.find(c=>c.task==='research').input);
      assert.equal(scanOverview.pages[0].text,'');
      assert.deepEqual(scanOverview.visualPages,scan.pageEvidence);
      await choosePaper('Research figures');
      await page.evaluate(async reader=>{
        const {owner,id}=JSON.parse(sessionStorage.getItem('research-guide-fixture'));
        const {localSet}=await import('/@fs/'+reader+'/lib/local-data/database.ts');
        await localSet(owner,'research:guide:'+id,{version:1,pageCount:3,hasText:true,scannedPages:[3],visionPages:[1,2,3],
          figures:[],overview:{title:'旧版文字导读',answer:'旧版只看正文',sections:[],citedPages:[1],scope:'正文'}});
        window.failFigurePage=2;
        window.failOverview=true;
      },reader);
    }
    const original=await position();
    const initialTokens=await estimatedTokens();assert(initialTokens>0);
    const expectedInvalidations=await page.evaluate(()=>window.balanceInvalidations)+(mobile?1:3);
    await button('开始预处理',sheet).click();
    if(!mobile) {
      await sheet.getByRole('alert').filter({hasText:'视觉接口暂不可用'}).waitFor();
      const partial=await stored();
      const remainingTokens=await estimatedTokens();assert(remainingTokens>0 && remainingTokens<initialTokens);
      assert.equal(partial.overview.title,'旧版文字导读');
      assert.equal(partial.overviewIncludesPageEvidence,undefined);
      assert.deepEqual(partial.pageEvidence.map(item=>item.page),[1]);
      assert.ok(partial.figures.some(f=>f.caption.includes('Response in treated cells')));
      assert.equal(await button(/图表目录|整理图表|仅生成文字导读/,sheet).count(),0);
      await page.keyboard.press('Escape');
      await sheet.waitFor({state:'hidden'});
      assert.deepEqual(await position(),original);
      await start.click();
      await button('继续预处理',sheet).click();
      await sheet.getByRole('alert').filter({hasText:'汇总暂时失败'}).waitFor();
      const beforeSummary=await stored();
      const summaryTokens=await estimatedTokens();assert(summaryTokens>0 && summaryTokens<remainingTokens);
      assert.deepEqual(beforeSummary.pageEvidence.map(row=>row.page),[1,2,3]);
      assert.equal(beforeSummary.overview.title,'旧版文字导读');
      assert.equal(beforeSummary.overviewIncludesPageEvidence,undefined);
      await button('继续预处理',sheet).click();
    }
    await button('去提问',sheet).waitFor();
    await page.waitForFunction(expected=>window.balanceInvalidations>=expected,expectedInvalidations);
    assert.equal(await page.evaluate(()=>window.balanceInvalidations),expectedInvalidations,'one balance update per run, including interrupted jobs');
    const guide=await stored();
    assert.equal(guide.overview.title,'合成论文导读');
    if(!mobile) console.log('PASS Visual detection extracts a raster chart from a textless PDF and resumes a partially processed paper after a model failure without changing reading progress.');
    assert.deepEqual(guide.figures.map(f=>f.label),['Fig. 1','Figure 2','Table 1']);
    assert.match(guide.figures[0].references[0].text,/shows the difference/);
    assert.deepEqual(guide.visionPages,[1,2,3]);
    assert.equal(await estimatedTokens(),0);
    const detections=await page.evaluate(()=>window.researchCalls.filter(c=>c.task==='research-figure-detection'&&!/Scan/.test(c.input.title)).map(c=>({page:c.input.page,bytes:c.input.image.dataUrl.length})));
    assert.deepEqual(detections.map(c=>c.page),mobile?[1,2,3]:[1,2,2,3]);
    assert.ok(detections.every(c=>c.bytes>100));
    const overviewInput=await page.evaluate(()=>window.researchCalls.find(c=>c.task==='research' && !/Scan/.test(c.input.title)).input);
    assert.deepEqual(overviewInput.visualPages,guide.pageEvidence);
    assert.equal(overviewInput.visualSource,'saved-guide');
    assert.ok(overviewInput.pages.some(row=>row.text.includes('Figure 1 shows')));
    assert.equal(guide.overviewIncludesPageEvidence,true);
    assert.equal(await button(/图表目录|整理图表/,sheet).count(),0);
    await page.screenshot({path:path.join(screenshots,(mobile?'phone':'desktop')+'-prepared.png')});
    await button('去提问',sheet).click();
    await sheet.waitFor({state:'hidden'});
    await page.locator('.research-assistant-heading').getByRole('button',{name:'AI 深度预处理'}).click();
    await page.waitForFunction(id=>document.querySelector('[aria-label="选择文献"]')?.value==='research:'+id,books.id);
    if(mobile) {assert.equal(await shelves.count(),0);assert.equal(await textBooks.count(),0);}
    else {
      await shelves.selectOption('english');
      await textBooks.getByRole('option',{name:'English shelf sample'}).waitFor({state:'attached'});
    }
    await page.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});
    assert.equal(new URL(page.url()).searchParams.get('paper'),books.id);
    await page.getByRole('textbox',{name:'向科研助手提问',exact:true}).waitFor();
    assert.equal(await page.getByRole('region',{name:'图表目录',exact:true}).count(),0);
    await button('选择图表').click();
    const directory=page.getByRole('region',{name:'图表目录',exact:true});
    await directory.waitFor();
    assert.equal(await button('继续 AI 整理图表',directory).count(),0);
    const tabs=page.getByRole('tablist',{name:'科研辅助功能'});
    const active=name=>tabs.getByRole('tab',{name,exact:true}).getAttribute('aria-selected');
    assert.deepEqual(await tabs.getByRole('tab').allTextContents(),['翻译与解读','概览','问答']);
    assert.equal(await active('问答'),'true');
    const panel=page.getByRole('tabpanel').filter({visible:true});
    const question=panel.getByRole('textbox',{name:'向科研助手提问',exact:true});
    async function ask(text, task) {
      await question.fill(text);
      await button('发送',panel).click();
      await page.waitForFunction(text=>window.researchCalls.some(c=>c.input?.question===text),text);
      await panel.locator('.research-chat-turn').getByText(text,{exact:true}).waitFor();
      const call=await page.evaluate(text=>window.researchCalls.find(c=>c.input?.question===text),text);
      assert.equal(call.task,task);
      return call.input;
    }
    assert.equal(await button('论文问答').count()+await button('图表问答').count(),0);
    await page.screenshot({path:path.join(screenshots,(mobile?'phone':'desktop')+'-directory.png')});
    await button('查看 Fig. 1 · 第 1 页',directory).click();
    await button(/^放大查看 /).click();
    const lightbox=page.locator('[role=dialog].research-figure-lightbox');
    await button('放大图表',lightbox).click();
    await lightbox.getByText('150%',{exact:true}).waitFor();
    await button('关闭大图',lightbox).click();
    await question.fill('这张图中两组的表现如何？');
    await button('更换图表').click();
    await directory.waitFor();
    await button('收起图表目录').click();
    await directory.waitFor({state:'hidden'});
    assert.equal(await question.inputValue(),'这张图中两组的表现如何？');
    assert.equal(await panel.getByRole('textbox').count(),1);
    if(mobile) {
      await page.setViewportSize({width:320,height:440});
      await question.focus();
      await button('更换图表').tap();
      const scrollArea=panel.locator('.research-conversation');
      const visibleHeight=await scrollArea.evaluate(el=>el.clientHeight);
      console.log('Narrow directory height at 320×440:',visibleHeight);
      await page.screenshot({path:path.join(screenshots,'phone-320-short-directory.png')});
      assert.ok(visibleHeight>=44,'at least one row of the directory must remain tappable');
      await button('查看 Table 1 · 第 2 页',directory).tap();
      await button('移除附图').waitFor();
      await button('更换图表').tap();
      await button('查看 Fig. 1 · 第 1 页',directory).tap();
      await button('移除附图').waitFor();
      assert.equal(await question.inputValue(),'这张图中两组的表现如何？');
      assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      await page.setViewportSize({width:390,height:850});
    }
    await page.screenshot({path:path.join(screenshots,(mobile?'phone':'desktop')+'-question.png')});
    const request=await ask('这张图中两组的表现如何？','research-vision');
    await panel.getByText('所选图表的合成解读',{exact:true}).first().waitFor();
    assert.equal(request.selection,undefined);
    assert.equal(request.page,1);
    assert.equal((request.previousImages||[]).length,0);
    assert.match(request.context,/Response in treated cells/);
    assert.ok(request.sourceExcerpts.some(source=>source.page===1&&source.text.includes('Figure 1 shows the difference between groups')));
    assert.ok(request.sourceExcerpts.some(source=>source.page===2&&source.text.includes('preceding page')));
    assert.deepEqual(request.image.region,guide.figures[0].region);
    assert.ok(request.image.width>400);
    await button('保存图表解读').click();
    await page.getByText('图表解读已加入阅读笔记',{exact:true}).waitFor();
    await button('更换图表').click();
    await button('查看 Table 1 · 第 2 页',directory).click();
    const second=await ask('表中的误差如何比较？','research-vision');
    assert.equal(second.page,2);
    assert.deepEqual(second.image.region,guide.figures[2].region);
    assert.equal((second.previousImages||[]).length,0);
    assert.ok(second.history.some(turn=>turn.content==='这张图中两组的表现如何？'));
    assert.match(second.preparationNotes,/合成论文导读/);
    assert.match(second.context,/Treatment estimates/);
    await panel.locator('.research-chat-turn').getByText('这张图中两组的表现如何？',{exact:true}).waitFor();
    await panel.getByText('表中的误差如何比较？',{exact:true}).waitFor();
    const draft='待补充参考材料的草稿';
    await question.fill(draft);
    await tabs.getByRole('tab',{name:'概览',exact:true}).click();
    await panel.locator('.research-result').getByText('合成实验观察。',{exact:true}).waitFor();
    assert.equal(await panel.locator('.research-result button').count(),0);
    await tabs.getByRole('tab',{name:'问答',exact:true}).click();
    assert.equal(await question.inputValue(),draft);
    await button('移除附图').click();
    await button('选择图表').waitFor();
    assert.equal(await button(/^放大查看 /).count(),0);
    assert.equal(await question.inputValue(),draft);
    const picker=page.getByRole('region',{name:'选取引用原文'});
    await button('引用选文').click();
    await picker.waitFor();
    assert.equal(await button('使用这段选文',picker).isDisabled(),true);
    await button('取消',picker).click();
    assert.equal(await question.inputValue(),draft);
    assert.equal(await panel.getByRole('region',{name:'本次提问附件'}).count(),0);
    await button('引用选文').click();
    await picker.waitFor();
    const readingPage=page.getByRole('spinbutton',{name:'论文页码'}).filter({visible:true});
    await readingPage.fill('2');await readingPage.press('Enter');
    await page.waitForFunction(()=>document.querySelector('.rpv-original-pane canvas')?.dataset.renderedPage==='2');
    const picked=await selectProse('Table 1 presents the estimates');
    await button('使用这段选文',picker).click();
    await panel.getByRole('region',{name:'本次提问引用'}).getByText(picked,{exact:true}).waitFor();
    assert.equal(await question.inputValue(),draft);
    await button('移除引用选文').click();
    assert.equal(await page.evaluate(()=>window.researchCalls.filter(call=>call.input?.question).length),2);
    await page.reload();
    assert.deepEqual((await stored()).figures.map(f=>f.id),guide.figures.map(f=>f.id));
    assert.equal((await stored()).overview.title,'合成论文导读');
    // A fresh open through the shelf must reuse the stored guide without
    // issuing another overview. Figure references in the original text link to it.
    const open=page.locator('.research-shelf-open:visible').first();
    const pdf=page.locator('.rpv-original-pane canvas').first();
    await Promise.race([open.waitFor(),pdf.waitFor()]);
    if(await open.isVisible()) await open.click();
    if(await button('收起科研助手').isVisible())await button('收起科研助手').click();
    const pageNumber=page.getByRole('spinbutton',{name:'论文页码'}).filter({visible:true});
    await pageNumber.fill('2');await pageNumber.press('Enter');
    const reference=button('查看 Figure 1 · 原图在第 1 页');
    await page.waitForFunction(()=>document.querySelector('.rpv-original-pane canvas')?.dataset.renderedPage==='2');
    await reference.first().scrollIntoViewIfNeeded();
    if(mobile) {
      let bounds=await reference.first().boundingBox();
      let cx=bounds.x+bounds.width/2,cy=bounds.y+bounds.height/2;
      await page.touchscreen.tap(cx,cy); await page.touchscreen.tap(cx,cy);
      await page.waitForTimeout(350);
      assert.equal(await question.isVisible(),false,'a double tap must not open the chart');
      const cdp=await context.newCDPSession(page);
      const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
      await touch('touchStart',cx,cy); await touch('touchMove',cx,cy-30); await touch('touchEnd');
      await page.waitForTimeout(350);
      assert.equal(await question.isVisible(),false,'a scroll over the citation must not open it');
      await reference.first().scrollIntoViewIfNeeded();
      bounds=await reference.first().boundingBox();cx=bounds.x+bounds.width/2;cy=bounds.y+bounds.height/2;
      await touch('touchStart',cx,cy); await page.waitForTimeout(650); await touch('touchEnd');
      assert.ok(await page.evaluate(()=>window.getSelection()?.toString().length>0),'long press must still select source text');
      assert.equal(await question.isVisible(),false);
      await page.evaluate(()=>window.getSelection()?.removeAllRanges()); await cdp.detach();
    }
    const box=await reference.first().boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height/2;
    const hit=await page.evaluate(({x,y})=>{
      const el=document.elementFromPoint(x,y);
      return {tag:el?.tagName,class:el?.className,originalText:el?.textContent?.slice(0,120),
        collapsed:window.getSelection()?.isCollapsed,x,y,viewport:[innerWidth,innerHeight]};
    },{x,y});
    if(mobile) await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
    await question.waitFor().catch(error=>{throw new Error('Inline citation click failed on '+(mobile?'phone':'desktop')+' '+JSON.stringify(hit),{cause:error});});
    assert.equal(await active('问答'),'true');
    await page.locator('.research-figure-citation').filter({hasText:'正文引用 · 第 2 页'}).waitFor();
    assert.equal(await pdf.getAttribute('data-rendered-page'),'2');
    assert.equal(await page.evaluate(()=>window.researchCalls.filter(c=>['research','research-vision','research-figure-detection'].includes(c.task)).length),0);
    {
      if(mobile) await button('收起科研助手').click();
      const selected=await selectProse('Table 1 presents the estimates');
      if(mobile) await page.getByRole('toolbar',{name:'科研选文操作'}).getByRole('button',{name:'翻译 / 解析',exact:true}).click();
      else {assert.equal(await active('问答'),'true');await tabs.getByRole('tab',{name:'翻译与解读',exact:true}).click();}
      await button('翻译选文',panel).waitFor();
      await button('翻译选文',panel).click();
      await panel.getByText('译文已验证',{exact:true}).waitFor();
      await button('深度解读',panel).click();
      await button('解读选文',panel).click();
      await panel.getByText('解读已验证',{exact:true}).waitFor();
      const prompts=await page.evaluate(()=>window.selectionPrompts);
      assert.deepEqual(prompts.map(item=>item.action),['translate','explain']);
      for(const item of prompts){
        assert.equal(item.selection.text,selected);
        assert.deepEqual(item.allowedPages,[2]);
      }
      assert.equal(await active('翻译与解读'),'true');
      assert.equal(await panel.locator('blockquote').first().innerText(),selected);
      assert.equal(await panel.getByRole('textbox').count(),0);
      await tabs.getByRole('tab',{name:'问答',exact:true}).click();
      // The inline citation attaches a page-one crop. Selecting text on page
      // two only makes the excerpt available until the reader explicitly adds it.
      await button('引用选文').click();
      const both=await ask('如何结合当前引文解读这张图？','research-vision');
      assert.deepEqual(both.image.region,guide.figures[0].region);
      assert.equal(both.selection.text,selected);
      assert.equal(both.selection.page,2);
      assert.ok(both.sourceExcerpts.some(source=>source.page===2&&source.text.includes('preceding page')));
      assert.ok(both.history.some(turn=>turn.content==='表中的误差如何比较？'));
      assert.match(both.preparationNotes,/合成论文导读/);
      assert.equal(await button('移除引用选文').count(),0);
      const draft='把图去掉后仅问这段文字';
      await question.fill(draft);
      await button('移除附图').click();
      await button('选择图表').waitFor();
      assert.equal(await button(/^放大查看 /).count(),0);
      assert.equal(await question.inputValue(),draft);
      await button('引用选文').click();
      const quoteOnly=await ask(draft,'research');
      assert.equal(quoteOnly.selection.text,selected);
      assert.equal(quoteOnly.selection.page,2);
      assert.equal(quoteOnly.image,undefined);
      assert.ok(quoteOnly.pages.some(p=>p.page===1&&p.text.length>0));
      assert.equal(await button('移除引用选文').count(),0);
      const asked=await ask('全文用了哪些方法？','research');
      assert.deepEqual(asked.visualPages,guide.pageEvidence);
      assert.equal(asked.visualSource,'saved-guide');
      assert.equal(asked.selection,undefined,'a whole-paper question must not implicitly attach selected text');
      assert.equal(asked.image,undefined);
      assert.ok(asked.history.some(turn=>turn.content===draft));
      assert.equal(await button('移除引用选文').count(),0);
      await panel.getByText('如何结合当前引文解读这张图？',{exact:true}).waitFor();
      await panel.getByText(draft,{exact:true}).waitFor();
      const follow=await ask('全文中哪些结果与前面的方法对应？','research');
      assert.ok(follow.history.some(turn=>turn.content==='全文用了哪些方法？'));
      assert.ok(follow.history.some(turn=>turn.content===draft));
    }
    const openMenu=()=>button('切换对话',panel).click();
    const switchChat=async name=>{await openMenu();await button('打开对话 '+name).click();};
    const firstTitle='这张图中两组的表现如何？';
    await question.fill('延迟返回的第一会话问题');
    await button('发送',panel).click();
    await page.waitForFunction(()=>typeof window.releaseChat==='function');
    await button('新建对话',panel).click();
    assert.equal(await question.inputValue(),'');
    assert.equal(await panel.locator('.research-chat-turn').count(),0);
    assert.equal(await button('移除附图').count(),0);
    const other=await ask('第二条会话的独立问题','research');
    assert.deepEqual(other.history,[]);
    assert.equal(other.selection,undefined);
    assert.match(other.preparationNotes,/合成论文导读/);
    await question.fill('第二条会话的未发送草稿');
    await page.evaluate(()=>window.releaseChat());
    await switchChat(firstTitle);
    await panel.getByText('只属于第一会话的结果',{exact:true}).waitFor();
    assert.equal(await question.inputValue(),'');
    const next=await ask('继续第一条会话','research');
    assert.ok(next.history.some(turn=>turn.content==='延迟返回的第一会话问题'));
    assert.ok(!next.history.some(turn=>turn.content==='第二条会话的独立问题'));
    await switchChat('第二条会话的独立问题');
    assert.equal(await panel.getByText('只属于第一会话的结果',{exact:true}).count(),0);
    assert.equal(await question.inputValue(),'第二条会话的未发送草稿');
    // Reload directly after switching: the chosen thread is a committed action.
    await page.reload();
    await question.waitFor();
    assert.equal(await question.inputValue(),'第二条会话的未发送草稿');
    await switchChat(firstTitle);
    await panel.getByText('只属于第一会话的结果',{exact:true}).waitFor();
    await button('选择图表').click();
    await button('查看 Table 1 · 第 2 页',directory).click();
    await button('移除附图').waitFor();
    await question.fill('随第一条会话保存的表格草稿');
    await switchChat('第二条会话的独立问题');
    assert.equal(await button('移除附图').count(),0);
    await openMenu();
    await button('重命名 第二条会话的独立问题').click();
    await page.getByRole('textbox',{name:'对话名称'}).fill('方法讨论');
    await button('保存',page.locator('.reading-conversation-popover')).click();
    await button('打开对话 方法讨论').click();
    assert.equal(await question.inputValue(),'第二条会话的未发送草稿');
    await page.reload();
    await question.waitFor();
    await switchChat(firstTitle);
    await button('移除附图').waitFor();
    assert.equal(await question.inputValue(),'随第一条会话保存的表格草稿');
    await openMenu();
    await button('删除 方法讨论').click();
    await button('确认删除').click();
    assert.equal(await button('打开对话 方法讨论').count(),0);
    await button('打开对话 '+firstTitle).click();
    assert.equal(await question.inputValue(),'随第一条会话保存的表格草稿');
    console.log('PASS Independent paper chats, cached guide reuse, rename/delete, per-chat images and drafts, cold restore and delayed reply routing.');
    // Build a pre-migration session in a document without a mounted reader,
    // so live session persistence cannot overwrite the synthetic older record.
    await page.route(origin+'/legacy-fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local fixture</title>'}));
    await page.goto(origin+'/legacy-fixture');
    const savedNotes=await page.evaluate(async({reader,mobile,request})=>{
      const {owner,id}=JSON.parse(sessionStorage.getItem('research-guide-fixture'));
      const base='/@fs/'+reader+'/lib/';
      const {saveLocalReaderSession}=await import(base+'local-data/reader-session.ts');
      const {getResearchPaper}=await import(base+'research-storage.ts');
      const image={...request.image,kind:'region',page:request.page};
      await saveLocalReaderSession(owner,'research',id,id,{
        tab:mobile?'selection':'figures',assistantOpen:true,imageSelection:image,
        question:'原论文问答草稿',imageQuestion:'原图表问答草稿',
        messages:[{id:'old-paper-answer',question:'旧会话中论文用了哪种方法？',
          result:{title:'先前的全文结果',answer:'论文问答也保留在本机。',sections:[],citedPages:[1]}}],
        imageMessages:[{id:'old-image-answer',question:'旧会话中两组的差异是多少？',
          result:{title:'先前的读图结果',answer:'旧回答保留在本机。',sections:[],citedPages:[1]},
          sources:[{page:image.page,region:image.region}]}],
      });
      return (await getResearchPaper(owner,id)).notes;
    },{reader,mobile,request});
    assert.equal(savedNotes.length,1);
    await page.goto(origin+'/research?paper='+encodeURIComponent(books.id));
    await page.locator('.research-chat-turn').getByText('旧会话中两组的差异是多少？',{exact:true}).waitFor();
    await page.getByText('旧回答保留在本机。',{exact:true}).waitFor();
    assert.equal(await active('问答'),'true');
    await panel.locator('.research-chat-turn').getByText('旧会话中论文用了哪种方法？',{exact:true}).waitFor();
    await panel.getByText('论文问答也保留在本机。',{exact:true}).waitFor();
    assert.equal(await question.inputValue(),'原图表问答草稿\n\n原论文问答草稿');
    assert.equal(await panel.getByRole('textbox').count(),1);
    await button('移除附图').waitFor();
    if(mobile){await button('收起科研助手').click();await button('更多阅读操作').click();}
    await button(mobile?'笔记与书签':'阅读笔记').click();
    assert.deepEqual(await page.evaluate(async reader=>{
      const {owner,id}=JSON.parse(sessionStorage.getItem('research-guide-fixture'));
      const {getResearchPaper}=await import('/@fs/'+reader+'/lib/research-storage.ts');
      return (await getResearchPaper(owner,id)).notes;
    },reader),savedNotes);
    await page.getByRole('complementary',{name:'科研笔记与书签'}).getByText(savedNotes[0].quote,{exact:false}).first().waitFor();
    if(mobile) {
      await button('收起阅读记录').click();
      await button('AI 助读').click();
      await page.setViewportSize({width:320,height:760});
      const translate=tabs.getByRole('tab',{name:'翻译与解读',exact:true});
      await translate.click();
      const bounds=await translate.evaluate(tab=>{
        const nav=tab.parentElement,highlight=getComputedStyle(nav,'::before'),range=document.createRange();
        range.selectNodeContents(tab);
        const text=range.getBoundingClientRect(),button=tab.getBoundingClientRect();
        return {buttonLeft:button.left,buttonRight:button.right,textLeft:text.left,textRight:text.right,
          highlightLeft:nav.getBoundingClientRect().left+parseFloat(highlight.left)+new DOMMatrixReadOnly(highlight.transform).m41,
          highlightWidth:parseFloat(highlight.width)};
      });
      assert.equal(await active('翻译与解读'),'true');
      assert.ok(bounds.textLeft>=bounds.buttonLeft&&bounds.textRight<=bounds.buttonRight&&bounds.buttonRight<=320,JSON.stringify(bounds));
      assert.ok(Math.abs(bounds.highlightLeft-bounds.buttonLeft)<1&&Math.abs(bounds.highlightWidth-(bounds.buttonRight-bounds.buttonLeft))<1,JSON.stringify(bounds));
      await page.screenshot({path:path.join(screenshots,'phone-320-selection.png')});
    }
    assert.deepEqual(await page.evaluate(()=>window.researchCalls.filter(c=>c.task!=='research-identity').map(c=>c.task)),[]);
    console.log('PASS Restored legacy '+(mobile?'selection':'figures')+' image Q&A, kept saved note, no model replay'+(mobile?' and 320px active-tab text and highlight fit':''));
    if(mobile){
      await button('收起科研助手').click();
      await page.setViewportSize({width:390,height:850});
    }
    await readingPage.fill('2');await readingPage.press('Enter');
    await page.waitForFunction(()=>document.querySelector('.rpv-original-pane canvas')?.dataset.renderedPage==='2');
    await button('翻译').click();
    await button('继续翻译').click();
    const translationState=()=>page.evaluate(()=>({
      controls:document.querySelector('.research-translation-controls')?.innerText,
      dialogs:[...document.querySelectorAll('[role=dialog]')].map(node=>node.innerText.slice(-800)),
      blocks:window.translatedBlocks.length,
    }));
    await page.waitForFunction(()=>window.translatedBlocks.length>0,null,{timeout:90000}).catch(async error=>{
      throw Error('Single-page translation failed: '+JSON.stringify(await translationState()),{cause:error});
    });
    await page.waitForFunction(()=>document.querySelector('.research-translation-controls progress')?.value>0);
    const selectedPages=await page.evaluate(()=>[...new Set(window.translatedBlocks.map(block=>block.page))]);
    assert.deepEqual(selectedPages,[2],'Page translation must be scoped to the chosen physical page');
    await page.getByRole('combobox',{name:'翻译范围'}).click();
    await page.getByRole('option',{name:'全文',exact:true}).click();
    await button('继续翻译').click({timeout:90000});
    await page.waitForFunction(()=>{
      const progress=document.querySelector('.research-translation-controls progress');
      return progress?.value>0&&progress.value===progress.max&&new Set(window.translatedBlocks.map(block=>block.page)).size===2;
    },null,{timeout:180000}).catch(async error=>{
      throw Error('Whole-paper continuation failed: '+JSON.stringify(await translationState()),{cause:error});
    });
    console.log('PASS Page-only translation and full-paper continuation translate both text-bearing PDF pages through the native dispatcher — '+(mobile?'phone':'desktop'));
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('PASS Research shelf preparation, durable overview and figure list, one composer with all four attachment combinations and inline citation — '+(mobile?'phone':'desktop'));
  }
} finally {await browser?.close();await server.close();}
