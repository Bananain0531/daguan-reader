import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const output=path.join(app,'test-results/research-background-service');await mkdir(output,{recursive:true});
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
function sample(){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for(let page=1;page<=3;page++){
    const stream=`BT /F 14 Tf 50 730 Td (Research methods page ${page}.) Tj ET\nBT /F 11 Tf 50 685 Td (Independent participants completed the experiment.) Tj ET\n.2 .5 .7 rg 80 400 80 170 re f .5 .7 .4 rg 230 400 80 120 re f\n0 g BT /F 11 Tf 50 365 Td (Figure ${page}. Measured response by group.) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 3 0 R >> >> /Contents ${objects.length+2} 0 R >>`,`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let pdf='%PDF-1.4\n';const offsets=[];objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});const end=pdf.length;
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Root 1 0 R /Size ${objects.length+1} >>\nstartxref\n${end}\n%%EOF`;
  return Buffer.from(pdf).toString('base64');
}
// Keep the real transport, dispatcher, PDF parsing, workflow, cache and guide
// assembly. Replace only the final native-provider call, inside this test Vite.
const fixture={name:'isolated-background-provider',enforce:'pre',
  configureServer(server){server.middlewares.use('/__research-background-test',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><title>Isolated research service</title>');});},
  transform(code,id){
    if(id.replaceAll('\\','/').endsWith('/local-assist/provider.ts')){
      const marker='export async function nativeCompletion(body: CompletionRequest, signal: AbortSignal | undefined, options: RequestOptions): Promise<Response> {';assert.ok(code.includes(marker));
      return code.replace(marker,marker+'\n return window.syntheticBackgroundProvider(body,signal,options);');
    }
    if(id.replaceAll('\\','/').endsWith('/local-assist/transport.ts')){
      const marker='const task = String(payload.task);';assert.ok(code.includes(marker));
      return code.replace(marker,marker+'\n window.transportScopes.push({task,scope:options.scope,snapshotScope:options.snapshot?.scope,model:options.snapshot?.connection.model,background:options.background});');
    }
  },
};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(app,'node_modules/.vite-research-background-service'),plugins:[fixture],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({channel:'msedge'});const context=await browser.newContext(),page=await context.newPage(),errors=[],external=[];
  page.setDefaultTimeout(60000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await page.addInitScript(()=>{
    window.providerCalls=[];window.transportScopes=[];window.holdPage=0;window.failOverview=false;
    window.syntheticBackgroundProvider=async(body,signal,options)=>{
      const prompt=JSON.parse(body.prompt);const row={task:options.task,model:options.connection.model,effort:options.connection.reasoningEffort,page:prompt.page,blocks:prompt.blocks?.map(block=>block.id),action:prompt.action};window.providerCalls.push(row);
      signal?.throwIfAborted();
      if(options.task==='research-figure-detection'&&prompt.page===window.holdPage){window.heldFigure=true;await new Promise((resolve,reject)=>{const cancel=()=>reject(new DOMException('Synthetic paused','AbortError'));signal.addEventListener('abort',cancel,{once:true});window.releaseFigure=()=>{signal.removeEventListener('abort',cancel);resolve();};});}
      signal?.throwIfAborted();let answer;
      if(options.task==='research-translation')answer={translations:prompt.blocks.map(block=>({id:block.id,translation:'本地合成译文，第'+block.page+'页，第'+(block.index+1)+'段。'}))};
      else if(options.task==='research-figure-detection')answer={page:prompt.page,summary:'此页合成实验包含两组柱状结果，正文交代实验方法。',hasVisuals:true,figures:[{kind:'figure',label:'Figure '+prompt.page,caption:'Measured response by group.',region:{x:.11,y:.26,width:.42,height:.25}}]};
      else if(options.task==='research'&&prompt.action==='overview'){
        if(window.failOverview){window.failOverview=false;return Response.json({error:{message:'Synthetic overview interrupted',type:'invalid_request_error'}},{status:403});}
        answer={title:'合成研究导读',answer:'三页实验资料的本地验证摘要。',sections:[{heading:'方法',content:'参与者完成合成实验。',pages:[1]}],citedPages:[1]};
      }else throw new Error('Unexpected real-service task '+options.task);
      return Response.json({model:options.connection.model,choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]});
    };
  });
  await page.goto(origin+'/__research-background-test');
  const fixtureData=await page.evaluate(async({reader,data})=>{
    const base='/@fs/'+reader+'/lib/',storage=await import(base+'research-storage.ts'),db=await import(base+'local-data/database.ts'),connections=await import(base+'local-assist/connections.ts');
    const owner='synthetic-real-background-'+crypto.randomUUID();db.setActiveLocalWorkspace(owner);
    let paper=await storage.importResearchPaper(owner,new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'Background fixture.pdf',{type:'application/pdf'}));
    const segments=[{page:1,text:'Independent participants completed the experiment.',rects:[{x:.08,y:.12,width:.7,height:.03}]}];
    paper=await storage.updateResearchPaper(owner,paper.id,{pageCount:3,notes:[{id:'preserved-note',page:1,quote:segments[0].text,content:'Keep this existing annotation.',segments,createdAt:1}],highlights:[{id:'preserved-highlight',quote:segments[0].text,color:'yellow',segments,createdAt:1}]});
    connections.saveConnection({...connections.savedConnection('codex','research-preprocess'),model:'synthetic-preparation-original',vision:true,reasoningEffort:'high'},'research-preprocess');
    const service=await import(base+'research-preparation-service.ts');window.fixture={owner,paper,base};window.service=service;
    return {owner,id:paper.id,notes:paper.notes,highlights:paper.highlights};
  },{reader,data:sample()});
  assert.equal(await page.evaluate(()=>window.providerCalls.length),0,'ordinary import or observer import must not call a provider');
  await page.evaluate(()=>{window.holdPage=2;window.run=window.service.startResearchPreparation(window.fixture.owner,window.fixture.paper);window.duplicate=window.service.startResearchPreparation(window.fixture.owner,window.fixture.paper);if(window.run!==window.duplicate)throw Error('Same paper started twice');});
  await page.waitForFunction(()=>window.heldFigure||window.service.getResearchPreparationSnapshot(window.fixture.owner,window.fixture.paper.id)?.phase==='failed');
  let state=await page.evaluate(()=>window.service.getResearchPreparationSnapshot(window.fixture.owner,window.fixture.paper.id));
  assert.equal(state.phase,'running',JSON.stringify(state));assert.equal(state.recognizedPages,3);assert.ok(state.translatedBlocks>0);assert.equal(state.visualPages,1);
  const first=await page.evaluate(async()=>{
    const {saveConnection,savedConnection}=await import(window.fixture.base+'local-assist/connections.ts');
    saveConnection({...savedConnection('kimi','research-chat'),model:'unrelated-chat-change'},'research-chat');
    saveConnection({...savedConnection('codex','research-preprocess'),model:'synthetic-preparation-next',vision:true,reasoningEffort:'low'},'research-preprocess');
    window.service.pauseResearchPreparation(window.fixture.owner,window.fixture.paper.id);await window.run;
    return {calls:window.providerCalls,scopes:window.transportScopes,state:window.service.getResearchPreparationSnapshot(window.fixture.owner,window.fixture.paper.id)};
  });
  assert.equal(first.state.phase,'paused');assert.ok(first.calls.every(call=>call.model==='synthetic-preparation-original'&&call.effort==='high'));
  assert.ok(first.scopes.every(call=>call.scope==='research-preprocess'&&call.snapshotScope==='research-preprocess'&&call.background===true));
  const translationCalls=first.calls.filter(call=>call.task==='research-translation');assert.ok(translationCalls.length>0);
  await page.reload();
  const restored=await page.evaluate(async({reader,owner,id})=>{
    const base='/@fs/'+reader+'/lib/',storage=await import(base+'research-storage.ts'),service=await import(base+'research-preparation-service.ts');
    const paper=await storage.getResearchPaper(owner,id);window.fixture={owner,paper,base};window.service=service;
    return service.loadResearchPreparationSnapshot(owner,id);
  },{reader,...fixtureData});
  assert.equal(restored.phase,'paused');assert.equal(restored.translatedBlocks,first.state.translatedBlocks);assert.equal(await page.evaluate(()=>window.providerCalls.length),0);
  await page.evaluate(()=>{window.failOverview=true;window.run=window.service.resumeResearchPreparation(window.fixture.owner,window.fixture.paper);});
  await page.waitForFunction(()=>['complete','failed'].includes(window.service.getResearchPreparationSnapshot(window.fixture.owner,window.fixture.paper.id)?.phase));
  const failed=await page.evaluate(async()=>({state:await window.run,calls:window.providerCalls}));
  assert.equal(failed.state.phase,'failed',JSON.stringify(failed.state));assert.equal(failed.state.visualPages,3);
  assert.equal(failed.calls.filter(call=>call.task==='research-translation').length,0,'resume must reuse translated blocks');
  assert.deepEqual(failed.calls.filter(call=>call.task==='research-figure-detection').map(call=>call.page),[2,3],'resume must skip saved visual page');
  assert.ok(failed.calls.every(call=>call.model==='synthetic-preparation-next'&&call.effort==='low'));
  const beforeRetry=failed.calls.length;
  const completed=await page.evaluate(async()=>{const state=await window.service.resumeResearchPreparation(window.fixture.owner,window.fixture.paper);return {state,calls:window.providerCalls};});
  assert.equal(completed.state.phase,'complete',JSON.stringify(completed.state));assert.equal(completed.state.overviewComplete,true);
  assert.deepEqual(completed.calls.slice(beforeRetry).map(call=>call.task),['research'],'overview-only retry must not translate or re-read saved image evidence');
  const final=await page.evaluate(async()=>{
    const before=window.providerCalls.length;await window.service.startResearchPreparation(window.fixture.owner,window.fixture.paper);
    const {localGet}=await import(window.fixture.base+'local-data/database.ts'),{researchGuideKey}=await import(window.fixture.base+'research-guide.ts'),{readResearchFile,getResearchPaper}=await import(window.fixture.base+'research-storage.ts');
    const guide=await localGet(window.fixture.owner,researchGuideKey(window.fixture.paper.id));
    const file=await readResearchFile(window.fixture.owner,window.fixture.paper.id),paper=await getResearchPaper(window.fixture.owner,window.fixture.paper.id);
    return {before,after:window.providerCalls.length,guide,paper,bytes:file.size,scopes:window.transportScopes};
  });
  assert.equal(final.before,final.after,'completed rerun must not reissue model requests');assert.equal(final.guide.figures.length,3);assert.equal(final.guide.pageEvidence.length,3);
  assert.ok(final.guide.figures.every(figure=>figure.thumbnail.startsWith('data:image/')));assert.deepEqual(final.paper.notes,fixtureData.notes);assert.deepEqual(final.paper.highlights,fixtureData.highlights);assert.equal(final.bytes,final.paper.size);
  assert.ok(final.scopes.every(row=>row.scope==='research-preprocess'&&row.background===true));assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  const report={passed:8,checks:['ordinary import has no AI calls','real PDF recognition + full translation + guide use one research-preprocess snapshot','same-paper duplicate is deduplicated','pause retains translation and visual page checkpoints','refresh restores paused state without automatic requests','resume skips translated blocks and saved figure pages','guide failure retries only overview; completed rerun does not call models','original thumbnails, PDF, notes and highlights remain intact'],translationRequests:translationCalls.length,firstRunModels:[...new Set(first.calls.map(call=>call.model))],resumedModels:[...new Set(completed.calls.map(call=>call.model))],external,errors,realModelCalls:0};
  await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));await context.close();
}finally{await browser?.close();await server.close();}
