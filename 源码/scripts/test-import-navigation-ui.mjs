import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const browser=await chromium.launch({channel:'msedge',headless:true}),context=await browser.newContext(),page=await context.newPage(),origin='http://127.0.0.1:5173';
try{
 await page.goto(origin+'/');await page.locator('[data-reader-ready="true"]').waitFor();
 await page.evaluate(()=>{const original=File.prototype.arrayBuffer;File.prototype.arrayBuffer=function(){if(this.name==='SwitchImport.txt'){const file=this;return new Promise(resolve=>{window.releaseImport=async()=>{File.prototype.arrayBuffer=original;resolve(await original.call(file));};});}return original.call(this);};});
 await page.getByLabel('导入书籍文件',{exact:true}).setInputFiles({name:'SwitchImport.txt',mimeType:'text/plain',buffer:Buffer.from('Chapter One\n\nMara stood by the river and thought about the letter.\n\nShe had promised to keep the appointment.\n')});
 for(let i=0;i<40;i++){if(await page.evaluate(()=>!!window.releaseImport))break;await page.waitForTimeout(50);}assert.equal(await page.evaluate(()=>!!window.releaseImport),true);
 const started=Date.now();await page.getByRole('link',{name:'切换到中文阅读',exact:true}).click();await page.getByRole('heading',{name:'中文书架',exact:true}).waitFor({timeout:10000});const navigationMs=Date.now()-started;
 await page.evaluate(()=>window.releaseImport());let found=false;for(let i=0;i<100;i++){found=await page.evaluate(async()=>{const db=await import('/lib/local-data/database.ts');return (await db.localList(db.activeLocalWorkspace(),'english:entry:')).some(row=>row.value.title==='SwitchImport');});if(found)break;await page.waitForTimeout(100);}assert(found,'import must finish in its original local workspace after reader unmount');
 const output=path.resolve('tmp/import-navigation');fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({passed:true,navigationMs,importContinued:true},null,2));console.log('PASS navigation during delayed import: '+navigationMs+'ms; import continues and persists after mode unmount.');
}finally{await browser.close();}
