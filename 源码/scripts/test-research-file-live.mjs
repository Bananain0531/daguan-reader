import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const {request,chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_RESEARCH_ORIGIN||'http://127.0.0.1:5173';assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const output=path.resolve('tmp/research-file-live');fs.mkdirSync(output,{recursive:true});
const sha=value=>createHash('sha256').update(value).digest('hex');
function fixture(){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 for(let n=1;n<=2;n++){const content=`BT /F1 16 Tf 60 710 Td (Account PDF source page ${n}) Tj ET\n`;objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${n===1?5:7} 0 R >>`,`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`);}
 const parts=[Buffer.from('%PDF-1.4\n')],offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(parts.reduce((sum,b)=>sum+b.length,0));parts.push(Buffer.from(`${i+1} 0 obj\n${objects[i]}\nendobj\n`));}
 parts.push(Buffer.from('%'+('isolated-'+Date.now()+' ').repeat(28000)+'\n'));const xref=parts.reduce((sum,b)=>sum+b.length,0);
 parts.push(Buffer.from('xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Root 1 0 R /Size '+(objects.length+1)+' >>\nstartxref\n'+xref+'\n%%EOF\n'));return Buffer.concat(parts);
}
const api=await request.newContext({baseURL:origin,storageState:'tmp/unified-ui-auth.json'});let browser,paper,owner;const checks=[];
async function json(method,url,body,expected=200){const r=await api.fetch(url,{method,headers:{Origin:origin,'X-Reading-Owner':owner},...(body!==undefined?{data:body}:{})});const data=await r.json();assert.equal(r.status(),expected,JSON.stringify({url,status:r.status(),error:data.error}));return data;}
try{
 owner=(await(await api.get('/api/account')).json()).user?.id;assert.ok(owner);
 const bytes=fixture(),id='pdf-'+sha(bytes),base='/api/research/library/'+id,now=Date.now();assert.ok(bytes.length>524288);
 paper=(await json('POST','/api/research/library',{mode:'register',paper:{id,name:'Isolated account PDF.pdf',title:'Account PDF cross-device validation',size:bytes.length,pageCount:2,page:2,createdAt:now,updatedAt:now}})).paper;
 const init=await json('POST',base+'/file',{size:bytes.length});assert.equal(init.chunkSize,262144);await json('GET',base+'/file',undefined,404);
 for(let index=0;index<Math.ceil(bytes.length/init.chunkSize);index++){const chunk=bytes.subarray(index*init.chunkSize,(index+1)*init.chunkSize),r=await api.put(base+'/file/uploads/'+init.uploadId+'/chunks/'+index,{headers:{Origin:origin,'X-Reading-Owner':owner,'Content-Type':'application/octet-stream','X-Research-Chunk-SHA256':sha(chunk)},data:chunk});assert.equal(r.status(),200);}
 const {manifest}=await json('POST',base+'/file/uploads/'+init.uploadId+'/complete',{});assert.equal(manifest.sha256,id.slice(4));paper=(await json('GET',base)).paper;assert.equal(paper.fileAvailable,true);
 checks.push('actual binary upload routes publish only a fully verified multi-chunk original PDF');
 const received=[];for(const chunk of manifest.chunks){const r=await api.get(base+'/file/chunks/'+chunk.index+'?generation='+manifest.generation,{headers:{'X-Reading-Owner':owner}});assert.equal(r.status(),200);assert.match(r.headers()['cache-control'],/no-store/);received.push(await r.body());}assert.equal(sha(Buffer.concat(received)),sha(bytes));
 checks.push('actual authenticated chunk downloads reproduce every original PDF byte');
 const note={id:'live-source-note',page:2,quote:'Account PDF source page 2',content:'Cross-device note retained.',createdAt:now},highlight={id:'live-source-highlight',color:'yellow',quote:note.quote,createdAt:now,segments:[{page:2,text:note.quote,rects:[{x:.098,y:.085,width:.4,height:.024}]}]};
 paper=(await json('PATCH',base,{annotation:{kind:'note',id:note.id,expectedVersion:0,value:note}})).paper;paper=(await json('PATCH',base,{annotation:{kind:'highlight',id:highlight.id,expectedVersion:0,value:highlight}})).paper;
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({storageState:'tmp/unified-ui-auth.json',viewport:{width:1395,height:884}}),page=await context.newPage(),errors=[];let downloads=0;
 page.on('pageerror',error=>errors.push(error.message));page.on('request',r=>{if(r.url().includes(base+'/file/chunks/'))downloads++;});
 await page.goto(origin+'/research?paper='+id,{waitUntil:'networkidle'});await page.waitForFunction(()=>document.querySelector('.rpv-page canvas')?.dataset.renderedPage==='2');assert.equal(await page.getByLabel('论文页码',{exact:true}).inputValue(),'2');assert.ok(downloads>=manifest.chunks.length);
 await page.getByRole('button',{name:'笔记',exact:true}).click();await page.locator('.research-note').filter({hasText:note.content}).waitFor();assert.equal(await page.locator('.research-highlight').count(),1);assert.ok(await page.locator('.rpv-saved-highlights i').count()>0);
 await page.screenshot({path:path.join(output,'actual-cloud-pdf-notes-and-highlights.png')});checks.push('a fresh browser opens the account PDF automatically on page 2 with its saved note and highlight; no file reimport');
 await page.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('transight-research');r.onsuccess=()=>{const db=r.result,tx=db.transaction('files','readwrite');tx.objectStore('files').clear();tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);};}));const before=downloads;
 await page.reload({waitUntil:'networkidle'});await page.waitForFunction(()=>document.querySelector('.rpv-page canvas')?.dataset.renderedPage==='2');assert.ok(downloads>=before+manifest.chunks.length);assert.deepEqual(errors,[]);checks.push('clearing the browser PDF cache restores the same document from the actual server');
 const denied=await api.get(base+'/file',{headers:{'X-Reading-Owner':'different-account'}});assert.equal(denied.status(),403);checks.push('account headers cannot grant access to another owner original');
 paper=(await json('GET',base)).paper;await json('DELETE',base,{expectedRevision:paper.revision});paper=undefined;await json('GET',base+'/file',undefined,404);checks.push('cloud document deletion removes access to its original file');
 const report={passed:true,checks,bytes:bytes.length,chunks:manifest.chunks.length,realModelCalls:0,productionChanged:false,server:'actual development API/database'};fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser?.close();if(paper){const current=await json('GET','/api/research/library/'+paper.id).catch(()=>undefined);if(current)await json('DELETE','/api/research/library/'+paper.id,{expectedRevision:current.paper.revision}).catch(()=>{});}await api.dispose();}
