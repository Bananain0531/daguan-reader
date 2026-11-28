import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_TEST_ORIGIN||'http://127.0.0.1:5173',output=path.resolve('tmp/local-data-browser');fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1395,height:884}}),errors=[],requests=[];
await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==origin&&/^https?:/.test(u.protocol))return route.abort();if(u.pathname==='/api/assist/v2'&&route.request().method()==='POST'){requests.push(u.pathname);return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'No paid model calls in this test'})});}return route.continue();});
const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
 const result=await page.evaluate(async()=>{
  const db=await import('/lib/local-data/database.ts'),backup=await import('/lib/local-data/backup.ts'),files=await import('/lib/local-data/file-store.ts');
  const owner='qa-local-'+crypto.randomUUID(),other=owner+'-other';
  await db.localSet(owner,'counter',0);await Promise.all(Array.from({length:25},()=>db.localMutate(owner,'counter',n=>(n||0)+1)));
  if(await db.localGet(owner,'counter')!==25)throw new Error('Lost concurrent transaction');
  if(await db.localGet(other,'counter')!==undefined)throw new Error('Workspace leak');
  const blob=new Blob(['PDF mock bytes'],{type:'application/pdf'});await db.localSet(owner,'notes:file:fixture',blob);
  const large=new Blob([new Uint8Array(3*1024*1024).fill(73)],{type:'application/octet-stream'});await files.writeLocalFile(owner,'notes:file:worker-hash',large);
  const expected=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await large.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join(''),pointer=await db.localGet(owner,'notes:file:worker-hash');if(pointer.kind==='transight-opfs-v1'&&pointer.sha256!==expected)throw new Error('Worker file hash mismatch');
  await db.localSet(owner,'notes:fixture',{id:'note',text:'saved source',attachment:blob});
  await db.localSet(owner,'preprocess:task:fixture',{status:'running',completed:3,total:5});
  await db.localSet(owner,'preprocess:batch:fixture',{scenes:[{summary:'A cached scene'}]});
  await db.localSet(owner,'ai:profile:test',{model:'test',apiKey:'must-not-export'});
  const chunks=[];await backup.writeLocalArchive(owner,new WritableStream({write(chunk){chunks.push(chunk);}}));
  const file=new File(chunks,'backup.zip'),target=owner+'-restored';
  const restored=await backup.restoreLocalArchive(target,[file]),pdf=await files.readLocalFile(target,'notes:file:fixture'),note=await db.localGet(target,'notes:fixture');
  if(!(pdf instanceof Blob)||await pdf.text()!=='PDF mock bytes')throw new Error('Original file not restored');
  if(!(note.attachment instanceof Blob)||await note.attachment.text()!=='PDF mock bytes')throw new Error('Embedded attachment not restored');
  if((await db.localGet(target,'preprocess:task:fixture')).status!=='paused')throw new Error('Restored job would automatically spend tokens');
  if(await db.localGet(target,'ai:profile:test')!==undefined)throw new Error('Credentials included in backup');
  await db.localSet(target,'notes:fixture',{id:'note',text:'Newer local note'});
  let rejected=false;try{await backup.restoreLocalArchive(target,[file]);}catch(error){rejected=/新的资料库/.test(error.message);}
  if((await db.localGet(target,'notes:fixture')).text!=='Newer local note'||!rejected)throw new Error('Restore overwrote conflict');
  for(const workspace of [owner,target])for(const row of await db.localList(workspace,''))await db.localDelete(workspace,row.key);
  return {transactions:25,restored:restored.imported,populatedTargetProtected:rejected,blob:true,nestedBlob:true,workerHashMiB:3,credentialsExcluded:true,resumedPaused:true};
 });
 assert.equal(result.transactions,25);assert.deepEqual(requests,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({passed:true,result,errors,modelRequests:requests},null,2));console.log('PASS browser local storage / backup: '+JSON.stringify(result));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}finally{await browser.close();}
