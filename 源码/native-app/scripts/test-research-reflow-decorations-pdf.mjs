import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchPreviewSample} from './preview/research-sample.mjs';
const app=path.resolve(import.meta.dirname,'..'),root=path.resolve(app,'..').replaceAll('\\','/'),out=path.join(app,'test-results/research-reflow-decorations-pdf');
fs.mkdirSync(out,{recursive:true});
const real=path.resolve(app,'../../.build-cache/neoread-source-review-20261125/docs/66_VLDB25- Oze_ Decentralized Graph-based Concurrency Control for Long-running Update Transactions.pdf');
const checks=[],errors=[],external=[];let browser,server;
try{
 server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(out,'vite-cache'),server:{host:'127.0.0.1',port:0,hmr:false},plugins:[{name:'decoration-check',configureServer(instance){instance.middlewares.use((req,res,next)=>{if(req.url!=='/__decoration-check')return next();res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Local PDF decoration checks</title>');});}}]});
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
 browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});await page.goto(origin+'/__decoration-check');
 const result=await page.evaluate(async({root,sample,real})=>{
  const base='/@fs/'+root,{retainResearchTextDocument}=await import(base+'/lib/research-import-recognition.ts'),{readPdfTextContent}=await import(base+'/lib/pdf-text-content.ts'),{buildResearchReflow}=await import(base+'/lib/research-reflow.ts'),{researchTranslationPageText}=await import(base+'/lib/research-translation-layout.ts'),{buildResearchTranslationBlocks}=await import(base+'/lib/research-translation-blocks.ts');
  async function inspect(encoded,numbers){
   const file=new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))]),lease=retainResearchTextDocument(file),{pdf}=await lease.doc.ready,report=[];
   try{for(const number of numbers){const p=await pdf.getPage(number),content=await readPdfTextContent(p),items=content.items.filter(item=>'str'in item),raw=researchTranslationPageText(items,p.view[2]-p.view[0]),source=await buildResearchTranslationBlocks([{page:number,text:raw}],pdf.numPages),translations=source.blocks.map(block=>({id:block.id,translation:/This work is licensed/.test(block.text)?'为了隔离长事务，传统系统在短事务较少时运行，例如夜间，或使用陈旧的物化视图。然而，\n本作品采用知识共享 BY-NC-ND 4.0 国际许可协议。版权由作者保留。ISSN 2150-8097。':'Cached '+block.id})),before=JSON.stringify(translations),derived=await buildResearchReflow(pdf,number,translations,[]),unknown=derived.some(block=>block.sourceFiltered)?await buildResearchReflow(pdf,number,source.blocks.map(block=>({id:block.id,translation:'Unrecognised cached text'})),[]):[];
    report.push({page:number,raw,kept:derived.map(block=>({id:block.id,text:block.text,translation:block.translation,sourceFiltered:block.sourceFiltered})),cacheRecordsUnchanged:JSON.stringify(translations)===before,mixedFooterFallback:unknown.filter(block=>block.sourceFiltered).every(block=>block.translation===undefined),removed:source.blocks.filter(block=>!derived.some(item=>item.id===block.id)).map(block=>block.text),allIdsCanonical:derived.every(block=>source.blocks.some(item=>item.id===block.id)),cachePreserved:derived.every(block=>block.sourceFiltered?block.translation==='为了隔离长事务，传统系统在短事务较少时运行，例如夜间，或使用陈旧的物化视图。然而，':block.translation==='Cached '+block.id)});
   }return report;}finally{lease.release();}
  }
  return {sample:await inspect(sample,[1,2,3]),real:await inspect(real,[1,2,5,8])};
 },{root,sample:researchPreviewSample().pdf,real:fs.readFileSync(real).toString('base64')});
 for(const p of result.sample){assert.match(p.raw,/Reading Lab \/ \d/);assert.match(p.raw,/Synthetic data for visual review only/);const text=p.kept.map(b=>b.text).join('\n');assert.doesNotMatch(text,/Reading Lab \/ \d/);assert.doesNotMatch(text,/Synthetic data for visual review only/);assert.doesNotMatch(text,/TRANSIGHT \/ READING LAB/);assert.ok(text.includes('Figure: a sample comparison'));assert.ok(text.includes('Choose the arrangement'));assert.ok(p.allIdsCanonical&&p.cachePreserved);}
 checks.push('all three real synthetic PDF pages omit repeating page furniture, retain prose/captions and original PDF text');
 const first=result.real[0].kept.map(b=>b.text).join('\n');for(const name of ['Jun Nemoto','Takashi Kambayashi','Takashi Hoshino','Hideyuki Kawashima'])assert.ok(first.includes(name),name);assert.ok(first.includes('ABSTRACT'));assert.ok(first.includes('Figure 1: Throughput'));assert.doesNotMatch(first,/This work is licensed under|ISSN 2150-8097/);const mixed=result.real[0].kept.find(block=>block.sourceFiltered);assert.ok(mixed.text.startsWith('To isolate the long transaction'));assert.ok(mixed.text.trimEnd().endsWith('However,'));assert.ok(mixed.translation.endsWith('然而，'));assert.ok(result.real[0].mixedFooterFallback&&result.real[0].cacheRecordsUnchanged);for(const p of result.real){assert.ok(p.allIdsCanonical&&p.cachePreserved);assert.ok(p.kept.reduce((sum,b)=>sum+b.text.length,0)>400);}
 checks.push('real Oze paper removes mixed small-print copyright suffix while preserving body, all authors, captions, canonical IDs and untouched caches');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,errors,external,...result},null,2));checks.forEach(check=>console.log('PASS '+check));
}catch(error){fs.writeFileSync(path.join(out,'failure.json'),JSON.stringify({error:String(error.stack||error),checks,errors,external},null,2));throw error;}finally{await browser?.close();await server?.close();}
