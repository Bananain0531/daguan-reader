import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import ts from 'typescript';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'playwright');
const directory=path.resolve('.sites-runtime/research-highlight-storage-tests');fs.mkdirSync(directory,{recursive:true});
const compiled=ts.transpileModule(fs.readFileSync('lib/research-storage.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const server=http.createServer((request,response)=>{
  if(new URL(request.url,'http://localhost').pathname==='/storage.mjs'){response.setHeader('Content-Type','text/javascript');response.end(compiled);}
  else response.end('<!doctype html><meta charset="UTF-8"><title>Research highlight storage tests</title>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:process.env.TRANSIGHT_BROWSER_CHANNEL||'msedge',headless:true});
const checks=[];
try{
  const context=await browser.newContext(),page=await context.newPage(),origin=`http://127.0.0.1:${server.address().port}`;
  await context.addInitScript(()=>{
    window.qaHighlight=(id='highlight',color='yellow')=>({id,color,quote:'First page evidence.\nSecond page evidence.',createdAt:123,
      segments:[{page:2,text:'First page evidence.',rects:[{x:.1,y:.2,width:.4,height:.03},{x:.1,y:.24,width:.2,height:.03}]},
        {page:3,text:'Second page evidence.',rects:[{x:.15,y:.1,width:.5,height:.04}]}]});
    window.qaFile=()=>new File(['%PDF-1.7\nhighlight fixture\n%%EOF'],'highlight.pdf',{type:'application/pdf'});
    window.qaOpen=()=>new Promise((resolve,reject)=>{const request=indexedDB.open('transight-research',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  });
  await page.goto(origin);
  const id=await page.evaluate(async()=>{
    const storage=await import('/storage.mjs'),paper=await storage.importResearchPaper('A',window.qaFile());
    if(paper.highlights.length!==0)throw Error('New documents must expose an empty highlight list.');
    await storage.updateResearchPaper('A',paper.id,{pageCount:10});
    const db=await window.qaOpen();
    await new Promise((resolve,reject)=>{const tx=db.transaction('papers','readwrite'),store=tx.objectStore('papers'),read=store.get(['A',paper.id]);
      read.onsuccess=()=>{const legacy=read.result;delete legacy.highlights;store.put(legacy);};tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();return paper.id;
  });
  await page.reload();
  const legacy=await page.evaluate(async id=>{
    const rows=await(await import('/storage.mjs')).listResearchPapers('A'),db=await window.qaOpen();
    const stillLegacy=await new Promise(resolve=>{const tx=db.transaction('papers'),read=tx.objectStore('papers').get(['A',id]);read.onsuccess=()=>resolve(!Object.hasOwn(read.result,'highlights'));});db.close();return {highlights:rows[0].highlights,stillLegacy};
  },id);
  assert.deepEqual(legacy,{highlights:[],stillLegacy:true});checks.push('old records without highlights read as [] without rewriting or deleting original metadata');

  const expected=await page.evaluate(async id=>{
    const storage=await import('/storage.mjs'),highlights=['yellow','green','blue','pink'].map(color=>window.qaHighlight(color,color));
    const snapshot=structuredClone(highlights),pending=storage.updateResearchPaper('A',id,{highlights});
    highlights[0].color='pink';highlights[0].segments[0].text='MUTATED';highlights[0].segments[0].rects[0].x=.9;
    highlights[0].segments[1].rects.push({x:0,y:0,width:1,height:1});highlights.push(window.qaHighlight('late'));
    await pending;return snapshot;
  },id);
  await page.reload();
  const restored=await page.evaluate(async id=>{
    const storage=await import('/storage.mjs'),first=(await storage.listResearchPapers('A'))[0];
    const expected=structuredClone(first.highlights);first.highlights[0].segments[0].rects[0].x=.99;first.highlights.length=0;
    const reread=(await storage.listResearchPapers('A'))[0],duplicate=await storage.importResearchPaper('A',new File([window.qaFile()],'renamed.pdf'));
    const other=await storage.importResearchPaper('B',window.qaFile());await storage.updateResearchPaper('B',id,{pageCount:10,highlights:[window.qaHighlight('other-account','green')]});
    return {expected,reread:reread.highlights,duplicate:duplicate.highlights,otherInitial:other.highlights,other:(await storage.listResearchPapers('B'))[0].highlights};
  },id);
  assert.deepEqual(restored.expected,expected);assert.deepEqual(restored.reread,expected);assert.deepEqual(restored.duplicate,expected);
  assert.deepEqual(restored.otherInitial,[]);assert.equal(restored.other[0].id,'other-account');
  checks.push('all colors, cross-page texts and rectangles survive reload and reimport with caller/result deep-copy isolation and account separation');

  const invalid=await page.evaluate(async id=>{
    const storage=await import('/storage.mjs'),base=window.qaHighlight(),rect={x:.1,y:.2,width:.4,height:.03};
    const values=[null,{},new Array(1),[base,structuredClone(base)],Array.from({length:2001},(_,n)=>({...base,id:'n'+n})),
      ...[{id:''},{id:' '},{id:'x'.repeat(201)},{color:'red'},{createdAt:-1},{createdAt:Infinity},{createdAt:NaN},{quote:''},{quote:' '},{quote:'x'.repeat(12001)},{segments:[]},{segments:null},{segments:[null]},{segments:new Array(1)},{segments:Array.from({length:9},()=>base.segments[0])}].map(patch=>[{...base,...patch}]),
      ...[0,-1,1.2,501,11].map(page=>[{...base,segments:[{...base.segments[0],page}]}]),
      ...['',' ',123,'x'.repeat(12001)].map(text=>[{...base,segments:[{...base.segments[0],text}]}]),
      [{...base,segments:[{...base.segments[0],text:'a'.repeat(6001)},{...base.segments[1],text:'b'.repeat(6000)}]}],
      ...[[],null,new Array(1),Array.from({length:301},()=>rect),[null]].map(rects=>[{...base,segments:[{...base.segments[0],rects}]}]),
      ...[{...rect,x:-.1},{...rect,y:-.1},{...rect,width:0},{...rect,height:0},{...rect,width:-.1},{...rect,height:-.1},{...rect,x:NaN},{...rect,y:Infinity},{...rect,width:NaN},{...rect,height:Infinity},{...rect,x:1.1},{...rect,y:1.1},{...rect,width:1.1},{...rect,height:1.1},{...rect,x:.9},{...rect,y:.99},{x:0,y:0,width:0,height:0}].map(bad=>[{...base,segments:[{...base.segments[0],rects:[bad]}]}])];
    const before=(await storage.listResearchPapers('A'))[0],errors=[];
    for(const highlights of values){try{await storage.updateResearchPaper('A',id,{highlights});errors.push('');}catch(error){errors.push(error.message);}}
    try{await storage.updateResearchPaper('A',id,{pageCount:2});errors.push('');}catch(error){errors.push(error.message);}
    const blank=await storage.importResearchPaper('unindexed',window.qaFile());
    try{await storage.updateResearchPaper('unindexed',blank.id,{highlights:[base]});errors.push('');}catch(error){errors.push(error.message);}
    return {errors,before,after:(await storage.listResearchPapers('A'))[0]};
  },id);
  assert.ok(invalid.errors.length>40&&invalid.errors.every(Boolean),'Every malformed highlight or out-of-document reference must reject');
  assert.deepEqual(invalid.after,invalid.before,'Rejected input must not replace committed metadata or highlights');
  checks.push('invalid identities, colors, timestamps, text budgets, rectangle counts/coordinates, duplicate IDs and page ranges reject without altering stored data');

  const limits=await page.evaluate(async({id,expected})=>{
    const storage=await import('/storage.mjs'),base=window.qaHighlight();
    const boundary={...base,quote:'q'.repeat(12000),segments:Array.from({length:8},(_,index)=>({page:index+1,text:'t'.repeat(1500),rects:Array.from({length:300},()=>({x:0,y:0,width:1,height:1}))}))};
    await storage.updateResearchPaper('A',id,{highlights:[boundary]});
    const readBoundary=(await storage.listResearchPapers('A'))[0].highlights[0];
    const many=Array.from({length:2000},(_,index)=>({...base,id:'allowed-'+index}));await storage.updateResearchPaper('A',id,{highlights:many});
    const count=(await storage.listResearchPapers('A'))[0].highlights.length;await storage.updateResearchPaper('A',id,{highlights:expected});
    return {text:readBoundary.quote.length,segments:readBoundary.segments.length,rects:readBoundary.segments[0].rects.length,count};
  },{id,expected});
  assert.deepEqual(limits,{text:12000,segments:8,rects:300,count:2000});checks.push('exact text, segment, rectangle and per-document limits remain accepted');

  const corrupted=await page.evaluate(async id=>{
    const storage=await import('/storage.mjs'),db=await window.qaOpen();
    const read=()=>new Promise(resolve=>{const tx=db.transaction('papers'),request=tx.objectStore('papers').get(['A',id]);request.onsuccess=()=>resolve(request.result);});
    const write=value=>new Promise((resolve,reject)=>{const tx=db.transaction('papers','readwrite');tx.objectStore('papers').put(value);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
    const original=await read(),results=[];
    for(const kind of ['rectangle','page','list']){
      const changed=structuredClone(original);if(kind==='rectangle')changed.highlights[0].segments[0].rects[0].width=0;
      if(kind==='page')changed.highlights[0].segments[0].page=11;if(kind==='list')changed.highlights=null;
      await write(changed);let message='';try{await storage.listResearchPapers('A');}catch(error){message=error.message;}
      results.push({message,preserved:JSON.stringify(await read())===JSON.stringify(changed)});await write(original);
    }
    db.close();return results;
  },id);
  for(const result of corrupted){assert.match(result.message,/原文件仍保留/);assert.equal(result.preserved,true);}
  checks.push('malformed persisted highlights are reported without silently repairing or deleting the original document');

  const otherTab=await context.newPage();await otherTab.goto(origin);
  await Promise.all([
    page.evaluate(async id=>{const storage=await import('/storage.mjs');for(let n=0;n<8;n++)await storage.updateResearchPaper('A',id,{page:2+n});},id),
    otherTab.evaluate(async id=>{const storage=await import('/storage.mjs');for(let n=0;n<8;n++)await storage.updateResearchPaper('A',id,{highlights:[window.qaHighlight('concurrent-'+n,'blue')]});},id),
  ]);
  const merged=await page.evaluate(async()=> (await(await import('/storage.mjs')).listResearchPapers('A'))[0]);
  assert.equal(merged.page,9);assert.equal(merged.highlights[0].id,'concurrent-7');
  await page.evaluate(async id=>{const storage=await import('/storage.mjs');await storage.updateResearchPaper('A',id,{page:4,notes:[{id:'note',page:1,quote:'note quote',content:'note content',createdAt:1}]});},id);
  assert.deepEqual(await page.evaluate(async()=> (await(await import('/storage.mjs')).listResearchPapers('A'))[0].highlights),merged.highlights);
  checks.push('atomic cross-tab page/highlight writes and later page/note updates retain both independently committed values');

  const failure=await page.evaluate(async id=>{
    const storage=await import('/storage.mjs'),original=IDBObjectStore.prototype.put,before=(await storage.listResearchPapers('A'))[0];
    let succeeded=false,abortError='',quotaError='';
    IDBObjectStore.prototype.put=function(...args){const request=original.apply(this,args);if(this.name==='papers')request.addEventListener('success',()=>{succeeded=true;this.transaction.abort();});return request;};
    try{await storage.updateResearchPaper('A',id,{highlights:[window.qaHighlight('must-not-commit')]});}catch(error){abortError=error.message;}finally{IDBObjectStore.prototype.put=original;}
    const afterAbort=(await storage.listResearchPapers('A'))[0];
    IDBObjectStore.prototype.put=function(...args){if(this.name==='papers')throw new DOMException('QA full','QuotaExceededError');return original.apply(this,args);};
    try{await storage.updateResearchPaper('A',id,{highlights:[]});}catch(error){quotaError=error.message;}finally{IDBObjectStore.prototype.put=original;}
    return {before,afterAbort,afterQuota:(await storage.listResearchPapers('A'))[0],succeeded,abortError,quotaError};
  },id);
  assert.equal(failure.succeeded,true);assert.ok(failure.abortError);assert.match(failure.quotaError,/存储空间不足/);
  assert.deepEqual(failure.afterAbort,failure.before);assert.deepEqual(failure.afterQuota,failure.before);
  checks.push('request success followed by transaction abort and quota failure reject without pretending highlights were saved');

  const removed=await page.evaluate(async id=>{
    const storage=await import('/storage.mjs'),second=await storage.importResearchPaper('A',new File(['%PDF-1.7\nsecond document\n%%EOF'],'second.pdf'));
    await storage.updateResearchPaper('A',second.id,{pageCount:5,highlights:[window.qaHighlight('other-document','pink')]});
    await storage.deleteResearchPaper('A',id);
    const retained=(await storage.listResearchPapers('A'))[0],otherAccount=(await storage.listResearchPapers('B'))[0];
    const db=await window.qaOpen();
    const absent=await new Promise(resolve=>{const tx=db.transaction('papers'),request=tx.objectStore('papers').get(['A',id]);request.onsuccess=()=>resolve(request.result===undefined);});db.close();
    const reimported=await storage.importResearchPaper('A',window.qaFile());return {absent,retained:retained.highlights,other:otherAccount.highlights,reimported:reimported.highlights};
  },id);
  assert.equal(removed.absent,true);assert.equal(removed.retained[0].id,'other-document');assert.equal(removed.other[0].id,'other-account');assert.deepEqual(removed.reimported,[]);
  checks.push('deleting one PDF deletes its highlights while preserving other documents and accounts; a fresh import cannot resurrect deleted marks');
  fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify({passed:true,checks},null,2));
  console.log(JSON.stringify({passed:true,checks},null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
