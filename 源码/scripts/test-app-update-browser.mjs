import assert from 'node:assert/strict';
const {chromium}=await import('file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext();const page=await context.newPage();let body={configured:false};
await context.route('**/api/app-update',r=>r.fulfill({json:body}));await context.route('**/app-build.json',r=>r.fulfill({json:{buildId:'old'}}));
await page.goto('http://127.0.0.1:5175/settings/updates');
for(const [data,text] of [[{configured:false},'尚未配置'],[{configured:true,available:false},'没有可用'],[{configured:true,available:true,compatible:false},'不兼容'],[{configured:true,available:true,compatible:true},'发现新版本'],[{configured:true,available:false,compatible:true,buildId:'new',channel:'stable'},'发现新版本']]){body=data;await page.getByRole('button',{name:'检查更新',exact:true}).click();await page.waitForTimeout(500);await page.getByText(new RegExp(text)).waitFor();}
const other=await context.newPage();await other.goto('http://127.0.0.1:5175/login');await other.evaluate(async()=>{const m=await import('/lib/app-update/activity.ts');window.releaseUpdate=m.beginUpdateSensitiveActivity();});await other.waitForTimeout(100);
const blocked=await page.evaluate(async()=>{try{await (await import('/lib/app-update/activity.ts')).activateWebUpdate();return false;}catch(e){return String(e).includes('其他标签');}});assert.equal(blocked,true);await other.evaluate(()=>window.releaseUpdate());
const fallback=await page.evaluate(async()=>{Object.defineProperty(navigator,'locks',{value:undefined,configurable:true});try{await (await import('/lib/app-update/activity.ts')).activateWebUpdate();return false;}catch(e){return String(e).includes('自动激活已停用');}});assert.equal(fallback,true);
console.log('PASS five update UI states and cross-tab activity lock');await browser.close();

