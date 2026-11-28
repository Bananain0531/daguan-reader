import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const {chromium}=await (process.env.PLAYWRIGHT_MODULE
 ? import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_MODULE)).href)
 : import('playwright')).catch(()=>{throw new Error('请安装本地 Playwright，或设置 PLAYWRIGHT_MODULE 为现有 Playwright 模块入口的绝对路径。');});
const origin=process.env.EMBEDDING_PREVIEW_URL||'http://127.0.0.1:1442';
const modulePath='/@fs/'+path.resolve(here,'../../lib/local-assist/embedding-runtime.ts').replaceAll('\\','/');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext(),page=await context.newPage(),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',message=>{if(message.type()==='error')console.error(message.text());});
 await context.route('**/*',route=>{const target=new URL(route.request().url());if(/^https?:$/.test(target.protocol)&&target.origin!==origin){external.push(target.href);return route.abort();}return route.continue();});
 await page.goto(origin+'/favicon.svg');
 const report=await page.evaluate(async(modulePath)=>{
  const runtime=await import(modulePath);const started=performance.now();
  await runtime.prepareEmbeddingModel();const readyMs=performance.now()-started;
  const text=('这是一段讨论人物离开家乡之后生活变化的正文。她逐渐适应了沙漠中的日常生活，也开始理解邻居的文化习惯。\n').repeat(45)+'最后一段含有表情😀并应保持完整。';
  const windows=await runtime.splitEmbeddingText(text,{maxTokens:400,overlap:40});
  let furthest=0;for(const item of windows){if(item.start>furthest||item.end<=item.start||/^[\uDC00-\uDFFF]/.test(text.slice(item.start,item.end))||/[\uD800-\uDBFF]$/.test(text.slice(item.start,item.end)))throw new Error('Unstable or incomplete chunk offsets');furthest=Math.max(furthest,item.end);}if(furthest!==text.length)throw new Error('Tail omitted');
  const queries=await runtime.embedLocalTexts(['她为什么不再回复朋友的信？','How do plants make food from sunlight?'],'query');
  const passages=await runtime.embedLocalTexts(['She had grown tired of her friend\'s accusations and stopped replying to his letters.','Plants convert sunlight into chemical energy through photosynthesis.','The bus departs at seven in the morning.'],'passage');
  const dot=(a,b)=>a.reduce((sum,n,i)=>sum+n*b[i],0),scores=queries.map(q=>passages.map(p=>dot(q,p)));
  if(scores[0].indexOf(Math.max(...scores[0]))!==0||scores[1].indexOf(Math.max(...scores[1]))!==1)throw new Error('Semantic/cross-language retrieval failed');
  for(const row of [...queries,...passages])if(row.length!==384||Math.abs(dot(row,row)-1)>.01)throw new Error('Embedding dimensions or normalization invalid');
  let longRejected=false;try{await runtime.embedLocalTexts(['超长正文'.repeat(1000)],'passage');}catch{longRejected=true;}if(!longRejected)throw new Error('Oversize text silently truncated');
  const controller=new AbortController();controller.abort();let aborted=false;try{await runtime.embedLocalTexts(['cancelled'],'query',{signal:controller.signal});}catch(e){aborted=e.name==='AbortError';}if(!aborted)throw new Error('Cancellation ignored');
  runtime.cancelEmbeddingPreparation();const cachedAt=performance.now();await runtime.prepareEmbeddingModel();const cachedReadyMs=performance.now()-cachedAt;
  let incompleteImportRejected=false;try{await runtime.importEmbeddingModel([new File(['bad'],'config.json')]);}catch{incompleteImportRejected=true;}if(!incompleteImportRejected)throw new Error('Incomplete model import accepted');
  return {readyMs:Number(readyMs.toFixed(2)),cachedReadyMs:Number(cachedReadyMs.toFixed(2)),totalMs:Number((performance.now()-started).toFixed(2)),windows:windows.length,scores,longRejected,aborted,incompleteImportRejected,state:runtime.embeddingModelState(),revision:runtime.LOCAL_EMBEDDING_REVISION};
 },modulePath);
 const importReport=await page.evaluate(async(modulePath)=>{
   const runtime=await import(modulePath),names=['config.json','tokenizer_config.json','special_tokens_map.json','tokenizer.json','onnx/model_quantized.onnx'];
   const files=[];for(const name of names){const response=await fetch('/vendor/embeddings/models/Xenova/multilingual-e5-small/'+name);files.push(new File([await response.arrayBuffer()],name.split('/').at(-1)));}
   runtime.cancelEmbeddingPreparation();for(const key of await caches.keys())if(key.startsWith('daguan-e5-small-'))await caches.delete(key);
   const started=performance.now();await runtime.importEmbeddingModel(files);return {modelImported:true,importMs:Number((performance.now()-started).toFixed(2))};
 },modulePath);
 await context.route('**/vendor/embeddings/models/**',route=>route.abort());
 await page.evaluate(async(modulePath)=>{const runtime=await import(modulePath);await runtime.prepareEmbeddingModel();const result=await runtime.embedLocalTexts(['本地导入后仍可使用'],'query');if(result[0].length!==384)throw new Error('Imported cache model failed');},modulePath);
 if(errors.length||external.length)throw new Error(JSON.stringify({errors,external}));
 const out=path.resolve(here,'../test-results/local-embedding-runtime');await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'report.json'),JSON.stringify({ok:true,...report,...importReport,importedCacheWithoutModelNetwork:true,external,errors},null,2));console.log(JSON.stringify({ok:true,...report,...importReport,importedCacheWithoutModelNetwork:true,external,errors},null,2));
}finally{await browser.close();}
