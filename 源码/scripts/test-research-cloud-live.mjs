import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const {request,chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_RESEARCH_ORIGIN||'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname),'Live checks are local-only.');
const output=path.resolve('tmp/research-cloud-live');fs.mkdirSync(output,{recursive:true});
const context=await request.newContext({baseURL:origin,storageState:'tmp/unified-ui-auth.json'}),anonymous=await request.newContext({baseURL:origin});
const checks=[];let paper,owner;
async function call(method,url,body,expected=200,headers={}){const response=await context.fetch(url,{method,headers:{Origin:origin,'X-Reading-Owner':owner,...headers},...(body!==undefined?{data:body}:{})});const data=await response.json();assert.equal(response.status(),expected,JSON.stringify({method,url,status:response.status(),error:data.error}));assert.match(response.headers()['cache-control'],/no-store/);return data;}
try{
 const account=await (await context.get('/api/account')).json();assert.ok(account.user?.id,'A local test session is required.');owner=account.user.id;
 assert.equal((await anonymous.get('/api/research/library')).status(),401);
 await call('GET','/api/research/library',undefined,403,{'X-Reading-Owner':'different-account'});
 checks.push('real local routes reject anonymous and mismatched-owner requests');
 const now=Date.now(),id='pdf-'+createHash('sha256').update('isolated-research-cloud-live-'+now).digest('hex');
 const original={id,name:'cloud-live-test.pdf',title:'Isolated cloud storage validation',size:123,pageCount:2,page:1,createdAt:now,updatedAt:now};
 paper=(await call('POST','/api/research/library',{mode:'register',paper:original})).paper;
 const note=(id,content)=>({id,page:1,quote:'Source evidence.',content,createdAt:now});
 const [a,b]=await Promise.all(['A','B'].map(label=>call('PATCH','/api/research/library/'+id,{annotation:{kind:'note',id:'note-'+label,expectedVersion:0,value:note('note-'+label,label)}})));
 assert.ok(a.paper&&b.paper);paper=(await call('GET','/api/research/library/'+id)).paper;assert.equal(paper.notes.length,2);
 checks.push('independent same-location additions survive concurrent real HTTP requests and database commits');
 const stale=paper,changed=note('note-A','First device revision');
 paper=(await call('PATCH','/api/research/library/'+id,{annotation:{kind:'note',id:'note-A',expectedVersion:stale.noteVersions['note-A'],value:changed}})).paper;
 const conflict=await call('PATCH','/api/research/library/'+id,{annotation:{kind:'note',id:'note-A',expectedVersion:stale.noteVersions['note-A'],value:note('note-A','Stale second device')}},409);
 assert.equal(conflict.paper.notes.find(n=>n.id==='note-A').content,changed.content);
 checks.push('stale edits return 409 with the current cloud version and never overwrite the first editor');
 const highlight={id:'highlight-live',color:'yellow',quote:'Source evidence.',createdAt:now,segments:[{page:1,text:'Source evidence.',rects:[{x:.1,y:.2,width:.3,height:.02}]}]};
 paper=(await call('PATCH','/api/research/library/'+id,{annotation:{kind:'highlight',id:highlight.id,expectedVersion:0,value:highlight}})).paper;
 const reread=(await call('GET','/api/research/library/'+id)).paper;assert.deepEqual(reread.highlights[0],highlight);assert.equal(reread.notes.length,2);assert.ok((await call('GET','/api/research/library')).papers.some(p=>p.id===id));
 checks.push('notes and exact page/rectangle anchors reload from the actual server database');
 const browser=await chromium.launch({channel:'msedge',headless:true});try{
  const viewer=await browser.newContext({storageState:'tmp/unified-ui-auth.json',viewport:{width:1395,height:884}}),page=await viewer.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/research?paper='+id,{waitUntil:'networkidle'});
  await page.getByLabel('本机未导入原始 PDF',{exact:true}).waitFor();
  await page.locator('.research-note').filter({hasText:'First device revision'}).waitFor();
  assert.equal(await page.locator('.research-note').count(),2);assert.equal(await page.locator('.research-highlight').count(),1);
  assert.deepEqual(errors,[]);await page.screenshot({path:path.join(output,'actual-cloud-notes-without-local-pdf.png')});
  checks.push('actual browser UI reads server notes and highlights without a local PDF or local annotation copy');
 }finally{await browser.close();}
 paper=(await call('GET','/api/research/library/'+id)).paper;
 await call('DELETE','/api/research/library/'+id,{expectedRevision:paper.revision});paper=undefined;
 await call('GET','/api/research/library/'+id,undefined,404);
 const deleted=await call('POST','/api/research/library',{mode:'migrate',paper:{...original,notes:[note('note-A','Old legacy copy')]}},409);assert.equal(deleted.deleted,true);assert.equal(deleted.paperId,id);
 checks.push('cloud document deletion remains authoritative and old browser migration cannot recreate it');
 const report={passed:true,checks,realModelCalls:0,deployed:false,server:'actual local API and development database'};fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{if(paper)await call('DELETE','/api/research/library/'+paper.id,{expectedRevision:paper.revision}).catch(()=>{});await context.dispose();await anonymous.dispose();}
