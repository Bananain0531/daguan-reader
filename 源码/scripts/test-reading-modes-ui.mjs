import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_CHINESE_ORIGIN||'http://127.0.0.1:5173';
assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname));
const output=path.resolve('tmp/reading-modes-ui');fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[],errors=[];
try{
  const context=await browser.newContext();
  await context.route('**/*',async route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin)throw Error('Unexpected remote request '+url.origin);return route.continue();});
  const signup=await context.request.post(origin+'/api/auth/sign-up/username',{headers:{Origin:origin},data:{username:'modeqa_'+randomBytes(6).toString('hex'),password:'QA-'+randomBytes(22).toString('hex')}});assert.ok(signup.ok());
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  for(const [route,name,selector]of [['/','english','.reader-app'],['/research','research','.research-app'],['/chinese','chinese','.chinese-app']]){
    await page.goto(origin+route,{waitUntil:'networkidle'});await page.locator(selector).waitFor();
    assert.equal(await page.getByRole('navigation',{name:'阅读模式',exact:true}).count(),1);
    for(const width of [1395,700,690,390]){
      await page.setViewportSize({width,height:844});await page.waitForTimeout(100);
      const metrics=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,nav:(()=>{const r=document.querySelector('.reading-mode-nav')?.getBoundingClientRect();return r?{left:r.left,right:r.right}:null;})()}));
      assert.ok(metrics.width<=width+2,`${name} ${width} page overflow ${JSON.stringify(metrics)}`);
      assert.ok(metrics.nav&&metrics.nav.left>=0&&metrics.nav.right<=width+1,`${name} ${width} navigation overflow`);
      if(width===390||width===1395)await page.screenshot({path:path.join(output,`${name}-${width}.png`),fullPage:true});
      checks.push(`${name} ${width}: three modes visible without horizontal overflow`);
    }
  }
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors},null,2));console.log('PASS '+checks.length+' reading-mode layouts; English/research/Chinese, desktop/mobile, no page errors.');
}finally{await browser.close();}
