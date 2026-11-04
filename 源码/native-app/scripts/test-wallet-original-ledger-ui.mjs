// Actual reused WalletScreen -> native API boundary -> original Better Auth/routes/SQL.
// Only the IPC transport and fault timing are synthetic. No billing function is mocked.
// All accounts, credentials and balances exist only in this process's in-memory SQLite.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {startOriginalServiceFixture} from './native-original-service-fixture.mjs';

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(appRoot,'test-results/wallet-original-ledger-ui');
fs.mkdirSync(out,{recursive:true});
const checks=[];
const scope='Reused React WalletScreen and native-api.ts with synthetic IPC transport to genuine original Better Auth, billingRoute, SQL triggers and in-memory SQLite; not actual Tauri IPC';
const writeReport=extra=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'RUNNING',scope,checks,...extra},null,2)+'\n');
writeReport({});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const timeout=async predicate=>{for(let i=0;i<100;i++){if(await predicate())return;await wait(50);}throw Error('Synthetic UI/ledger condition timed out');};
const checked=name=>{checks.push({name,status:'PASS'});console.log('PASS '+name);writeReport({});};
let fixture,vite,browser;
try{
 fixture=await startOriginalServiceFixture({routeFactory:async({db,env})=>{env.BILLING_PRICES_JSON=JSON.stringify([{version:'SYNTHETIC-WALLET-PRICE',model:'synthetic-wallet-model',maxInputTokens:100,maxOutputTokens:3500,hit:1000,miss:2000,output:3000,conversionNumerator:1,conversionDenominator:1000}]);return{snapshot:()=>({topups:db.prepare('SELECT id,owner_id,amount,status,payment_reference FROM billing_topups ORDER BY created_at,id').all(),operations:Number(db.prepare('SELECT count(*) AS n FROM billing_admin_operations').get().n)})};}});
 const cookies=new Map(),requests=[],cancelled=[];
 const fault={loseCredit:0,loseRecharge:0,loseReview:0,failNextAccounts:0,failAccountsAfterCredit:false,holdUsage:false,usageA:null,usageB:null,releaseA:null};
 function updateCookies(response,jar=cookies){for(const value of response.headers.getSetCookie()){const pair=value.split(';',1)[0],split=pair.indexOf('=');if(split>0)jar.set(pair.slice(0,split),pair.slice(split+1));}}
 const cookieHeader=jar=>Array.from(jar,([key,value])=>key+'='+value).join('; ');
 async function realCall(route,body,jar=cookies){const response=await fetch(fixture.origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:fixture.origin,'Content-Type':'application/json',...(jar.size?{Cookie:cookieHeader(jar)}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error'});updateCookies(response,jar);return response;}
 const adminId=fixture.snapshot().adminUserId;
 const adminWallet=()=>fixture.snapshot().wallets.find(row=>row.owner_id===adminId);
 const {createServer}=await import(pathToFileURL(path.join(appRoot,'node_modules/vite/dist/node/index.js')).href);
 vite=await createServer({root:appRoot,configFile:path.join(appRoot,'vite.config.ts'),server:{host:'127.0.0.1',port:1428,strictPort:true},logLevel:'warn'});
 await vite.listen();
 const modulePath=process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
 const {chromium}=await import(pathToFileURL(modulePath).href);
 browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:1400,height:1000}});
 let rendererNetwork=0;
 await context.route('**/api/**',async route=>{rendererNetwork++;await route.fulfill({status:418,contentType:'application/json',body:'{"error":"Unexpected renderer API network request"}'});});
 const page=await context.newPage();
 await page.exposeFunction('__originalServiceIPC',async(command,args)=>{
  if(command==='account_service_status')return{configured:true,origin:fixture.origin,sessionPersistence:'process'};
  if(command==='account_service_cancel'){cancelled.push(args.requestId);return;}
  if(command!=='account_service_request')throw Error('Unexpected synthetic wallet IPC command');
  const body=args.body===undefined?undefined:JSON.parse(args.body),pathname=new URL(args.path,fixture.origin).pathname;
  // Record only operation identifiers and safe routing metadata, never credentials/cookies.
  requests.push({method:args.method,path:pathname,...(body?.idempotencyKey?{key:body.idempotencyKey}:{}),...(typeof body?.amountMicros==='number'?{amount:body.amountMicros}:{})});
  if(pathname==='/api/admin/accounts'&&fault.failNextAccounts){fault.failNextAccounts--;throw Error('Synthetic list refresh unavailable');}
  const response=await realCall(args.path,body),contentType=response.headers.get('content-type')||'application/json';
  let text=await response.text();
  if(contentType.includes('json')){
   const data=JSON.parse(text);
   if(data&&typeof data==='object'){
    // Match the native bridge's credentials boundary; the test's Cookie jar stays in Node.
    delete data.token;if(data.session&&typeof data.session==='object')delete data.session.token;
    if(pathname==='/api/wallet'&&data.recharge?.qrUrl){const image=await realCall(data.recharge.qrUrl);assert.equal(image.headers.get('content-type'),'image/png');data.recharge.qrUrl='data:image/png;base64,'+Buffer.from(await image.arrayBuffer()).toString('base64');}
   }
   text=JSON.stringify(data);
  }
  if(response.ok&&/\/credit$/.test(pathname)){
   if(fault.failAccountsAfterCredit){fault.failAccountsAfterCredit=false;fault.failNextAccounts=1;}
   if(fault.loseCredit){fault.loseCredit--;throw Error('Synthetic response lost after original ledger commit');}
  }
  if(response.ok&&pathname==='/api/wallet/recharges'&&fault.loseRecharge){fault.loseRecharge--;throw Error('Synthetic response lost after original pending recharge commit');}
  if(response.ok&&/\/recharges\/[^/]+\/(approve|reject)$/.test(pathname)&&fault.loseReview){fault.loseReview--;throw Error('Synthetic response lost after original review commit');}
  if(fault.holdUsage&&pathname===`/api/admin/accounts/${fault.usageA}/usage`){await new Promise(resolve=>{fault.releaseA=resolve;});}
  return{status:response.status,body:text,contentType};
 });
 await page.addInitScript(()=>{window.__TAURI_INTERNALS__={invoke:(command,args)=>window.__originalServiceIPC(command,args)};});
 await page.goto('http://127.0.0.1:1428');
 await page.getByRole('button',{name:'登录账户',exact:true}).click();
 await page.locator('#account-username').fill(fixture.adminUsername);
 await page.locator('#account-password').fill(fixture.adminPassword);
 await page.getByRole('button',{name:'登录并继续阅读',exact:true}).click();
 await page.getByRole('button',{name:'账户管理',exact:true}).waitFor();
 const account=await page.evaluate(async()=>await(await fetch('/api/account')).json());
 assert.equal(account.user.id,'transight:'+adminId);
 checked('component login preserves original Better Auth identity and process-only Cookie transport');
 const go=async target=>{await page.evaluate(target=>{history.pushState({},'',target);window.dispatchEvent(new Event('transight:native-route'));},target);await page.getByRole('heading',{name:target==='/admin'?'账户与充值管理':'钱包与充值',exact:true}).waitFor();await page.getByLabel('金额（人民币元）').waitFor();};
 const fillCredit=async(amount,reason)=>{await page.getByLabel('账户 ID',{exact:true}).fill(adminId);await page.getByLabel('金额（人民币元）').fill(amount);await page.getByLabel('调整或核验原因').fill(reason);};
 const doubleSubmit=()=>page.locator('.wallet-page form').first().evaluate(form=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
 const creditRequests=()=>requests.filter(row=>row.method==='POST'&&/\/credit$/.test(row.path));
 await go('/admin');
 await fillCredit('0.01','Synthetic same-tick duplicate submit');
 let before=fixture.snapshot(),count=creditRequests().length;
 await doubleSubmit();
 await page.getByRole('status').filter({hasText:'余额调整已记录'}).waitFor();
 await timeout(async()=>!await page.getByRole('button',{name:'记录余额调整',exact:true}).isDisabled());
 assert.equal(creditRequests().length-count,1);
 assert.equal(fixture.snapshot().ledgerRows-before.ledgerRows,1);
 assert.equal(adminWallet().balance,1_210_000);
 checked('same-tick double submit sends one request and creates one genuine credit ledger entry');

 await fillCredit('0.02','Synthetic lost credit response');
 before=fixture.snapshot();count=creditRequests().length;fault.loseCredit=1;
 await page.getByRole('button',{name:'记录余额调整',exact:true}).click();
 await page.getByRole('status').filter({hasText:'尚未收到操作确认'}).waitFor();
 await timeout(async()=>!await page.getByRole('button',{name:'记录余额调整',exact:true}).isDisabled());
 assert.equal(fixture.snapshot().ledgerRows-before.ledgerRows,1);assert.equal(adminWallet().balance,1_230_000);
 assert.equal(await page.getByLabel('金额（人民币元）').inputValue(),'0.02');
 await page.getByRole('button',{name:'记录余额调整',exact:true}).click();
 await page.getByRole('status').filter({hasText:'余额调整已记录'}).waitFor();
 await timeout(async()=>!await page.getByRole('button',{name:'记录余额调整',exact:true}).isDisabled());
 const retry=creditRequests().slice(count);assert.equal(retry.length,2);assert.equal(retry[0].key,retry[1].key);
 assert.equal(fixture.snapshot().ledgerRows-before.ledgerRows,1);assert.equal(adminWallet().balance,1_230_000);
 checked('lost credit response retries with identical idempotency key and original SQL never credits twice');

 await fillCredit('0.03','Synthetic confirmed credit refresh failure');
 before=fixture.snapshot();count=creditRequests().length;fault.failAccountsAfterCredit=true;
 await page.getByRole('button',{name:'记录余额调整',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'操作已确认，但列表刷新失败'}).waitFor();
 assert.equal(fixture.snapshot().ledgerRows-before.ledgerRows,1);assert.equal(creditRequests().length-count,1);
 assert.equal(adminWallet().balance,1_260_000);assert.equal(await page.getByLabel('金额（人民币元）').inputValue(),'');
 checked('acknowledged mutation followed by refresh failure is explicitly confirmed without a second credit');

 await go('/wallet');
 await page.locator('.wallet-pricing summary').click();
 await page.getByRole('heading',{name:'synthetic-wallet-model · SYNTHETIC-WALLET-PRICE',exact:true}).waitFor();
 assert.equal(await page.getByRole('cell',{name:'¥1',exact:true}).count(),2);assert.equal(await page.getByRole('cell',{name:'¥2',exact:true}).count(),2);assert.equal(await page.getByRole('cell',{name:'¥3',exact:true}).count(),2);
 await page.getByText('计费尚未启用；请以服务端配置为准。',{exact:true}).waitFor();
 checked('wallet discloses genuine service price versions and exact rates without implying billing is enabled');
 await page.getByLabel('金额（人民币元）').fill('0.04');await page.getByLabel('交易参考号',{exact:true}).fill('SYNTHETIC-RECHARGE-'+randomUUID());
 before=fixture.snapshot();count=requests.length;fault.loseRecharge=1;
 await doubleSubmit();
 await page.getByRole('status').filter({hasText:'尚未收到操作确认'}).waitFor();
 await timeout(async()=>!await page.getByRole('button',{name:'提交人工核验',exact:true}).isDisabled());
 let topups=fixture.snapshot().extension.topups;assert.equal(topups.length,1);assert.equal(topups[0].status,'pending');
 assert.equal(adminWallet().balance,1_260_000);assert.equal(fixture.snapshot().ledgerRows,before.ledgerRows);
 await page.getByRole('button',{name:'提交人工核验',exact:true}).click();
 await page.getByRole('status').filter({hasText:'已提交，待人工核验'}).waitFor();
 const rechargeRequests=requests.slice(count).filter(row=>row.path==='/api/wallet/recharges');assert.equal(rechargeRequests.length,2);assert.equal(rechargeRequests[0].key,rechargeRequests[1].key);
 assert.equal(fixture.snapshot().extension.topups.length,1);assert.equal(adminWallet().balance,1_260_000);
 checked('pending recharge double submit and lost-response replay create one pending record with no balance credit');

 await go('/admin');
 const topup=fixture.snapshot().extension.topups[0];
 await page.getByLabel('金额（人民币元）').fill('0.04');await page.getByLabel('核验到账参考号（确认充值时填写）').fill(topup.payment_reference);await page.getByLabel('调整或核验原因').fill('Synthetic exact amount/reference manual verification');
 before=fixture.snapshot();
 await page.getByLabel('金额（人民币元）').fill('0.05');
 await page.getByRole('button',{name:'确认到账',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Operation conflict'}).waitFor();
 await timeout(async()=>!await page.getByRole('button',{name:'确认到账',exact:true}).isDisabled());
 assert.equal(fixture.snapshot().ledgerRows,before.ledgerRows);assert.equal(fixture.snapshot().extension.topups[0].status,'pending');
 await page.getByLabel('金额（人民币元）').fill('0.04');await page.getByLabel('核验到账参考号（确认充值时填写）').fill('SYNTHETIC-WRONG-REFERENCE');
 await page.getByRole('button',{name:'确认到账',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Operation conflict'}).waitFor();
 await timeout(async()=>!await page.getByRole('button',{name:'确认到账',exact:true}).isDisabled());
 assert.equal(fixture.snapshot().ledgerRows,before.ledgerRows);assert.equal(fixture.snapshot().extension.topups[0].status,'pending');assert.equal(adminWallet().balance,1_260_000);
 checked('original SQL rejects mismatched approval amount and payment reference without ledger or balance changes');
 await page.getByLabel('核验到账参考号（确认充值时填写）').fill(topup.payment_reference);
 before=fixture.snapshot();count=requests.length;fault.loseReview=1;
 await page.getByRole('button',{name:'确认到账',exact:true}).evaluate(button=>{button.click();button.click();});
 await page.getByRole('status').filter({hasText:'服务端当前状态：已确认到账'}).waitFor();
 assert.equal(fixture.snapshot().ledgerRows-before.ledgerRows,1);assert.equal(adminWallet().balance,1_300_000);
 assert.equal(fixture.snapshot().extension.topups[0].status,'confirmed');
 assert.equal(requests.slice(count).filter(row=>/\/approve$/.test(row.path)).length,1);
 assert.equal(await page.getByRole('button',{name:'确认到账',exact:true}).count(),0);
 checked('double review plus lost acknowledgement reloads genuine confirmed state and credits exactly once');

 // If both acknowledgement and the recovery refresh are lost, retry the exact
 // original review. Its immutable audit payload must replay before terminal-state checks.
 const nextReference='SYNTHETIC-REVIEW-RETRY-'+randomUUID();
 const submitted=await realCall('/api/wallet/recharges',{amountMicros:50_000,reference:nextReference,idempotencyKey:randomUUID()});assert.equal(submitted.status,201);const nextTopup=await submitted.json();
 await go('/wallet');await go('/admin');
 await page.getByLabel('金额（人民币元）').fill('0.05');await page.getByLabel('核验到账参考号（确认充值时填写）').fill(nextReference);await page.getByLabel('调整或核验原因').fill('Synthetic review acknowledgement and refresh loss');
 before=fixture.snapshot();count=requests.length;fault.loseReview=1;fault.failNextAccounts=1;
 await page.getByRole('button',{name:'确认到账',exact:true}).click();
 await page.getByRole('status').filter({hasText:'尚未收到核验确认'}).waitFor();
 await timeout(async()=>!await page.getByRole('button',{name:'确认到账',exact:true}).isDisabled());
 assert.equal(fixture.snapshot().ledgerRows-before.ledgerRows,1);assert.equal(adminWallet().balance,1_350_000);assert.equal(fixture.snapshot().extension.topups.find(row=>row.id===nextTopup.id).status,'confirmed');
 await page.getByRole('button',{name:'确认到账',exact:true}).click();
 await page.getByRole('status').filter({hasText:'核验结果已记录'}).waitFor();
 const reviewRetries=requests.slice(count).filter(row=>/\/approve$/.test(row.path));assert.equal(reviewRetries.length,2);assert.equal(reviewRetries[0].key,reviewRetries[1].key);
 assert.equal(fixture.snapshot().ledgerRows-before.ledgerRows,1);assert.equal(adminWallet().balance,1_350_000);
 checked('review acknowledgement and refresh loss retain the same key; real terminal-state replay never credits twice');

 // A second original account has a distinct original balance, seeded only via the admin API.
 const ordinaryJar=new Map();
 const signup=await realCall('/api/auth/sign-up/username',{username:'wallet_race_'+randomUUID().replaceAll('-','').slice(0,10),password:fixture.adminPassword,rememberMe:false},ordinaryJar);
 assert.equal(signup.status,200);const ordinary=(await signup.json()).user;
 const credit=await realCall(`/api/admin/accounts/${ordinary.id}/credit`,{amountMicros:300_020,reason:'Synthetic inspection-race seed through original route',idempotencyKey:randomUUID()});assert.equal(credit.status,200);
 await go('/wallet');await go('/admin');
 fault.holdUsage=true;fault.usageA=adminId;fault.usageB=ordinary.id;
 await page.getByRole('button',{name:`查看 ${fixture.adminUsername} 用量`,exact:true}).click();
 await timeout(()=>typeof fault.releaseA==='function');
 const otherName=fixture.snapshot().users.find(row=>row.id===ordinary.id).username;
 await page.getByRole('button',{name:`查看 ${otherName} 用量`,exact:true}).click();
 await page.getByRole('heading',{name:`账户详情 · ${ordinary.id}`,exact:true}).waitFor();
 await page.getByText('余额 ¥0.30002 · 可用 ¥0.30002',{exact:true}).waitFor();
 fault.releaseA();fault.holdUsage=false;await wait(150);
 assert.equal(await page.getByRole('heading',{name:`账户详情 · ${ordinary.id}`,exact:true}).count(),1);
 assert.equal(await page.getByText('余额 ¥0.30002 · 可用 ¥0.30002',{exact:true}).count(),1);
 assert.equal(await page.getByText('余额 ¥1.35 · 可用 ¥1.35',{exact:true}).count(),0);
 assert.ok(cancelled.length>0);assert.equal(rendererNetwork,0);
 checked('late A response after fast B inspection cannot display A balance under B identity; prior request cancelled');
 checked('service micro-CNY balance precision remains visible instead of rounding small AI costs away');
 await page.screenshot({path:path.join(out,'wallet-original-ledger-admin.png'),fullPage:true});
 const safeSnapshot=fixture.snapshot();
 writeReport({status:'PASS',checks,snapshot:safeSnapshot,rendererApiNetworkAttempts:rendererNetwork,realPayment:false,realUserDatabase:false,transport:'synthetic IPC only; real original HTTP service and SQL ledger'});
 console.log('PASS wallet original-ledger component integration: '+checks.length+' checks');
}catch(error){writeReport({status:'FAIL',error:error instanceof Error?error.message:String(error)});throw error;}
finally{if(browser)await browser.close().catch(()=>{});if(vite)await vite.close();if(fixture)await fixture.close();}
