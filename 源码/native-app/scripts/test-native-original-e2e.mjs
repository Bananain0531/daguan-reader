// Real Windows WebView2 + Tauri IPC + original Better Auth/billing, synthetic data only.
// The binary compiled with this fixture origin is NEVER a deliverable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {startOriginalServiceFixture} from './native-original-service-fixture.mjs';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(appRoot, 'test-results/native-original-e2e');
fs.mkdirSync(out, {recursive: true});
const reportFile = path.join(out, 'report.json');
const checks = [];
const scope = 'Actual Windows Tauri/WebView2 IPC to original Better Auth and billing code; synthetic loopback service and in-memory SQLite only';
const writeReport = extra => fs.writeFileSync(reportFile, JSON.stringify({status:'RUNNING', scope, checks, ...extra}, null, 2));
writeReport({});
function checked(name) {checks.push({name,status:'PASS'});console.log('PASS '+name);writeReport({});}
function run(command, args, env) {
  return new Promise((resolve,reject) => {
    const child = spawn(command,args,{cwd:appRoot,env,stdio:'inherit',windowsHide:true});
    child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('Native fixture build failed: '+code)));
  });
}
async function freePort() {
  const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
let fixture, child, browser;
try {
  fixture = await startOriginalServiceFixture();
  const env = {...process.env, TRANSIGHT_ACCOUNT_ORIGIN:fixture.origin};
  const inheritedPath=process.env.PATH || process.env.Path || '';
  for(const name of Object.keys(env)) if(name.toLowerCase()==='path') delete env[name];
  env.PATH=path.dirname(process.execPath)+';'+inheritedPath;
  const tools=process.env.TRANSIGHT_NATIVE_TOOLS || path.resolve(appRoot,'../.native-tools');
  if (fs.existsSync(path.join(tools,'cargo/bin/cargo.exe'))) {
    env.CARGO_HOME=path.join(tools,'cargo');env.RUSTUP_HOME=path.join(tools,'rustup');
    env.PATH=path.join(tools,'mingw64/bin')+';'+path.join(tools,'cargo/bin')+';'+env.PATH;env.CC='gcc';env.CXX='g++';
  }
  const suppliedExe=process.env.TRANSIGHT_NATIVE_TEST_EXE;
  if (!suppliedExe) {
    console.log('Building isolated test binary against synthetic original service. No credentials are logged.');
    await run(process.execPath,[path.join(appRoot,'node_modules/@tauri-apps/cli/tauri.js'),'build','--no-bundle','--debug'],env);
    checked('native fixture binary builds with original-service bridge');
  } else {
    assert.ok(path.isAbsolute(suppliedExe),'TRANSIGHT_NATIVE_TEST_EXE must be an absolute path');
    assert.ok(fs.statSync(suppliedExe).isFile(),'Prebuilt native test executable must exist');
  }
  const port=await freePort();
  const profile=fs.mkdtempSync(path.join(out,'webview-profile-'));
  const exe=suppliedExe || path.join(appRoot,'src-tauri/target/debug/transight-native.exe');
  const runtime=path.join(profile,'native-runtime');
  fs.mkdirSync(runtime,{recursive:true});
  child=spawn(exe,[],{cwd:path.dirname(exe),env:{...env,TRANSIGHT_NATIVE_TEST_RUNTIME_DIR:runtime,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,WEBVIEW2_USER_DATA_FOLDER:path.join(profile,'webview')},windowsHide:true,stdio:['ignore','pipe','pipe']});
  let processErrors='';child.stderr.on('data',chunk=>{processErrors+=String(chunk);});
  let ready=false;
  for(let i=0;i<80;i++) {if(child.exitCode!==null)throw new Error('Native app exited before WebView2 became ready: '+processErrors.slice(0,500));try {const r=await fetch(`http://127.0.0.1:${port}/json/version`);if(r.ok){ready=true;break;}}catch{}await wait(250);}
  assert.ok(ready,'Actual WebView2 debugging endpoint must become ready');
  const modulePath=process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
  const {chromium}=await import(pathToFileURL(modulePath).href);
  browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context=browser.contexts()[0];let page;
  for(let i=0;i<60;i++){page=context.pages().find(p=>/tauri\.localhost|tauri:\/\/localhost/.test(p.url()));if(page)break;await wait(250);}
  assert.ok(page,'Bundled native asset page must exist');
  await page.getByRole('heading',{name:'今天，从哪一本开始？'}).waitFor({timeout:30000});
  const nativeState=await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('account_service_status'));
  assert.equal(nativeState.configured,true);assert.equal(nativeState.origin,fixture.origin,'Test executable must be built for this exact synthetic loopback origin; never send credentials to another service');assert.equal(nativeState.sessionPersistence,'process');
  checked('real bundled WebView2 can invoke authorized Tauri service status');
  // Observe only synthetic money-operation bodies. The wrapper calls the actual
  // native fetch unchanged; it never captures auth bodies, passwords or cookies.
  await page.evaluate(()=>{
    const actualFetch=window.fetch;
    window.__nativeWalletOperations=[];
    window.fetch=async(input,init)=>{
      const url=new URL(input instanceof Request?input.url:String(input),location.href);
      const method=(init?.method||(input instanceof Request?input.method:'GET')).toUpperCase();
      let operation;
      if(method==='POST'&&typeof init?.body==='string'&&(/^\/api\/admin\/(accounts\/[^/]+\/credit|recharges\/[^/]+\/(approve|reject))$/.test(url.pathname)||url.pathname==='/api/wallet/recharges')){
        operation={path:url.pathname,payload:JSON.parse(init.body)};window.__nativeWalletOperations.push(operation);
      }
      const response=await actualFetch.call(window,input,init);
      if(operation){operation.status=response.status;try{operation.result=await response.clone().json();}catch{}}
      return response;
    };
  });
  const api=async(route,body,headers={})=>page.evaluate(async({route,body,headers})=>{
    const r=await fetch(route,body===undefined?{cache:'no-store',headers}:{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  },{route,body,headers});
  async function until(read,test,label){
    for(let i=0;i<100;i++){const value=await read();if(test(value))return value;await wait(50);}
    throw new Error('Timed out: '+label);
  }
  async function home(){
    const back=page.getByRole('button',{name:'返回本机书架',exact:true});
    if(await back.count())await back.click();
    await page.getByRole('heading',{name:'今天，从哪一本开始？',exact:true}).waitFor();
  }
  async function openWallet(){await home();await page.getByRole('button',{name:'钱包与账户',exact:true}).click();await page.getByRole('heading',{name:'钱包与充值',exact:true}).waitFor();}
  async function openAdmin(){await home();await page.getByRole('button',{name:'账户管理',exact:true}).click();await page.getByRole('heading',{name:'账户与充值管理',exact:true}).waitFor();}
  async function adminRows(){const result=await api('/api/admin/accounts');assert.equal(result.status,200);return result.body;}
  async function operationFor(route){
    return until(()=>page.evaluate(route=>window.__nativeWalletOperations.filter(item=>item.path===route).at(-1),route),item=>item?.status!==undefined,'actual native operation acknowledgement');
  }
  const pendingSection=()=>page.getByRole('heading',{name:'待核验充值',exact:true}).locator('..');
  const pendingButton=(id,action)=>pendingSection().getByRole('button',{name:action==='approve'?'确认到账':'拒绝',exact:true}).locator('..').filter({hasText:id}).getByRole('button',{name:action==='approve'?'确认到账':'拒绝',exact:true});
  const seed=fixture.snapshot();
  await page.getByRole('button',{name:'登录账户',exact:true}).click();
  await page.locator('#account-username').fill(fixture.adminUsername);
  await page.locator('#account-password').fill(fixture.adminPassword);
  await page.getByRole('button',{name:'登录并继续阅读',exact:true}).click();
  await page.getByRole('button',{name:'账户管理',exact:true}).waitFor({timeout:30000});
  checked('original administrator logs in through real native Cookie jar and original server role');
  const account=await page.evaluate(async()=>await (await fetch('/api/account')).json());
  assert.equal(account.user.id,'transight:'+fixture.snapshot().adminUserId);
  assert.equal(account.user.username,fixture.adminUsername);
  const session=await page.evaluate(async()=>await (await fetch('/api/auth/get-session')).json());
  assert.equal(session.user.id,fixture.snapshot().adminUserId);
  assert.ok(!Object.hasOwn(session,'token') && !session.session?.token,'Session token must not reach renderer');
  checked('original normalized account ownership is preserved without exposing session token');
  await openWallet();
  await page.getByText('¥1.20',{exact:true}).first().waitFor({timeout:15000});
  const qr=page.getByAltText('管理员配置的收款二维码');await qr.waitFor();
  assert.match(await qr.getAttribute('src'),/^data:image\/png;base64,/);
  await qr.evaluate(async image=>{await image.decode();if(image.naturalWidth!==64||image.naturalHeight!==64)throw new Error('Unexpected synthetic QR image dimensions');});
  checked('original wallet displays the same-origin synthetic QR through real native raster transfer');
  const references={approve:'SYNTHETIC-APPROVE-'+randomUUID(),reject:'SYNTHETIC-REJECT-'+randomUUID()};
  async function submitRecharge(amount,reference){
    await page.getByLabel('金额（人民币元）').fill(amount);await page.getByLabel('交易参考号').fill(reference);
    await page.getByRole('button',{name:'提交人工核验',exact:true}).click();
    const operation=await until(()=>operationFor('/api/wallet/recharges'),item=>item.payload.reference===reference&&item.status!==undefined,'recharge acknowledgement');
    assert.equal(operation.status,201);assert.equal(operation.result.status,'pending');
    await page.getByRole('status').filter({hasText:'待人工核验'}).waitFor();return operation.result.id;
  }
  const approveId=await submitRecharge('1.00',references.approve);
  const rejectId=await submitRecharge('0.25',references.reject);
  let wallet=(await api('/api/wallet')).body;
  assert.equal(wallet.balanceMicros,1_200_000);assert.equal(wallet.billingEnabled,false);
  let adminData=await adminRows();
  for(const [id,amount,reference] of [[approveId,1_000_000,references.approve],[rejectId,250_000,references.reject]]){
    const topup=adminData.recharges.find(item=>item.id===id);assert.equal(topup.owner_id,seed.adminUserId);assert.equal(topup.amount,amount);assert.equal(topup.payment_reference,reference);assert.equal(topup.status,'pending');
  }
  assert.equal(fixture.snapshot().ledgerRows,seed.ledgerRows);
  checked('two original WalletScreen pending submissions preserve balance and ledger until administrator review');

  await openAdmin();
  const approvalReason='Synthetic native approval only; no real payment';
  await page.getByLabel('金额（人民币元）').fill('0.99');
  await page.getByLabel('核验到账参考号（确认充值时填写）').fill(references.approve);
  await page.getByLabel('调整或核验原因').fill(approvalReason);
  await pendingButton(approveId,'approve').click();
  let approval=await operationFor(`/api/admin/recharges/${approveId}/approve`);
  assert.equal(approval.status,409);assert.equal((await adminRows()).recharges.find(row=>row.id===approveId).status,'pending');
  assert.equal((await api('/api/wallet')).body.balanceMicros,1_200_000);assert.equal(fixture.snapshot().ledgerRows,seed.ledgerRows);
  await page.getByRole('alert').waitFor();
  checked('original approval rejects an incorrect verified amount without crediting or leaving a ledger row');
  await page.getByLabel('金额（人民币元）').fill('1.00');await pendingButton(approveId,'approve').click();
  approval=await until(()=>operationFor(`/api/admin/recharges/${approveId}/approve`),item=>item.payload.amountMicros===1_000_000&&item.status===200,'correct amount approval');
  await page.getByRole('status').filter({hasText:'核验结果已记录'}).waitFor();
  adminData=await adminRows();assert.equal(adminData.recharges.find(row=>row.id===approveId).status,'confirmed');
  wallet=(await api('/api/wallet')).body;assert.equal(wallet.balanceMicros,2_200_000);assert.equal(fixture.snapshot().ledgerRows,seed.ledgerRows+1);
  const approvedLedger=wallet.recentLedger.find(row=>row.kind==='approve'&&row.reference_id===approveId);assert.ok(approvedLedger);assert.equal(approvedLedger.amount,1_000_000);assert.equal(approvedLedger.reason,approvalReason);
  checked('original administrator UI approval credits exactly one matching topup on the same authoritative ledger');
  const approvedSnapshot=fixture.snapshot();
  const approvalReplays=await Promise.all([api(approval.path,approval.payload),api(approval.path,approval.payload)]);
  assert.deepEqual(approvalReplays.map(result=>result.status),[200,200]);
  assert.equal((await api(approval.path,{...approval.payload,reason:'Changed synthetic payload must conflict'})).status,409);
  assert.equal((await api(`/api/admin/recharges/${approveId}/reject`,{reason:'Synthetic attempted terminal reversal',idempotencyKey:randomUUID()})).status,409);
  assert.equal(fixture.snapshot().ledgerRows,approvedSnapshot.ledgerRows);assert.equal(fixture.snapshot().auditRows,approvedSnapshot.auditRows);assert.equal((await api('/api/wallet')).body.balanceMicros,2_200_000);
  checked('approval concurrent replay is idempotent and changed payload or terminal reversal is rejected');

  const rejectionReason='Synthetic native rejection only; no receipt verified';
  await page.getByLabel('金额（人民币元）').fill('');await page.getByLabel('核验到账参考号（确认充值时填写）').fill('');await page.getByLabel('调整或核验原因').fill(rejectionReason);
  await pendingButton(rejectId,'reject').click();
  const rejection=await operationFor(`/api/admin/recharges/${rejectId}/reject`);assert.equal(rejection.status,200);
  await page.getByRole('status').filter({hasText:'核验结果已记录'}).waitFor();
  assert.equal((await adminRows()).recharges.find(row=>row.id===rejectId).status,'rejected');assert.equal((await api('/api/wallet')).body.balanceMicros,2_200_000);assert.equal(fixture.snapshot().ledgerRows,approvedSnapshot.ledgerRows);
  const rejectedSnapshot=fixture.snapshot();assert.equal((await api(rejection.path,rejection.payload)).status,200);
  assert.equal((await api(`/api/admin/recharges/${rejectId}/approve`,{reason:'Synthetic attempted rejected approval',amountMicros:250_000,paymentReference:references.reject,idempotencyKey:randomUUID()})).status,409);
  assert.equal(fixture.snapshot().ledgerRows,rejectedSnapshot.ledgerRows);assert.equal(fixture.snapshot().auditRows,rejectedSnapshot.auditRows);
  checked('original rejection UI needs only a reason, never credits funds, and cannot later be approved');

  const creditReason='Synthetic native UI credit only; no real payment';
  const creditPath=`/api/admin/accounts/${seed.adminUserId}/credit`;
  await page.getByLabel('账户 ID').fill(seed.adminUserId);await page.getByLabel('金额（人民币元）').fill('0.10');await page.getByLabel('调整或核验原因').fill(creditReason);
  const creditCallsBefore=await page.evaluate(route=>window.__nativeWalletOperations.filter(row=>row.path===route).length,creditPath);
  await page.getByRole('heading',{name:'手动调整余额',exact:true}).locator('..').locator('form').evaluate(form=>{
    form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
  });
  const credit=await operationFor(creditPath);assert.equal(credit.status,200);
  await page.getByRole('status').filter({hasText:'余额调整已记录'}).waitFor();
  assert.equal(await page.evaluate(route=>window.__nativeWalletOperations.filter(row=>row.path===route).length,creditPath),creditCallsBefore+1);
  wallet=(await api('/api/wallet')).body;assert.equal(wallet.balanceMicros,2_300_000);assert.equal(fixture.snapshot().wallets.find(w=>w.owner_id===seed.adminUserId).balance,2_300_000);
  const creditedSnapshot=fixture.snapshot();assert.equal(creditedSnapshot.ledgerRows,seed.ledgerRows+2);
  const creditReplays=await Promise.all([api(credit.path,credit.payload),api(credit.path,credit.payload)]);assert.deepEqual(creditReplays.map(result=>result.status),[200,200]);
  assert.equal((await api(credit.path,{...credit.payload,amountMicros:200_000})).status,409);
  assert.equal(fixture.snapshot().ledgerRows,creditedSnapshot.ledgerRows);assert.equal(fixture.snapshot().auditRows,creditedSnapshot.auditRows);assert.equal((await api('/api/wallet')).body.balanceMicros,2_300_000);
  checked('original credit form blocks synchronous double submit and the native original API preserves replay idempotency');

  await page.getByRole('button',{name:`查看 ${fixture.adminUsername} 用量`,exact:true}).click();
  await page.getByRole('heading',{name:`账户详情 · ${seed.adminUserId}`,exact:true}).waitFor();
  await page.getByText('余额 ¥2.30 · 可用 ¥2.30',{exact:true}).waitFor();
  const detailSection=page.getByRole('heading',{name:`账户详情 · ${seed.adminUserId}`,exact:true}).locator('..');
  assert.equal(await detailSection.getByRole('heading',{name:'用量',exact:true}).count(),1);assert.equal(await detailSection.getByRole('heading',{name:'流水',exact:true}).count(),1);
  const usage=await api(`/api/admin/accounts/${seed.adminUserId}/usage`);assert.equal(usage.status,200);assert.equal(usage.body.balanceMicros,2_300_000);assert.deepEqual(usage.body.recentUsage,[]);assert.equal(usage.body.recentLedger.length,creditedSnapshot.ledgerRows);
  assert.equal(await detailSection.locator('.wallet-records dl').count(),usage.body.recentLedger.length);
  await detailSection.getByText(creditReason,{exact:true}).waitFor();await detailSection.getByText(approvalReason,{exact:true}).waitFor();
  checked('original admin usage drilldown displays the same balance, genuine ledger rows and explicit empty usage state');
  await page.screenshot({path:path.join(out,'native-original-admin-ledger.png'),fullPage:true});
  await openWallet();await page.getByText('¥2.30',{exact:true}).first().waitFor();
  const usageSection=page.getByRole('heading',{name:'近期用量',exact:true}).locator('..');await usageSection.getByText('暂无记录',{exact:true}).waitFor();
  const ledgerSection=page.getByRole('heading',{name:'余额流水',exact:true}).locator('..');assert.equal(await ledgerSection.locator('.wallet-records dl').count(),creditedSnapshot.ledgerRows);
  await ledgerSection.getByText(creditReason,{exact:true}).waitFor();await ledgerSection.getByText(approvalReason,{exact:true}).waitFor();
  checked('original WalletScreen shows the authoritative balance and immutable ledger without fabricating AI usage');
  await page.screenshot({path:path.join(out,'native-original-wallet.png'),fullPage:true});
  assert.equal((await api('/api/auth/sign-out',{})).status,200);assert.equal((await api('/api/wallet')).status,401);
  checked('original sign-out clears native session and server rejects wallet afterwards');
  const ordinary='native_e2e_'+randomUUID().replaceAll('-','').slice(0,10);
  await home();await page.getByRole('button',{name:'登录账户',exact:true}).click();await page.getByRole('tab',{name:'注册',exact:true}).click();
  await page.locator('#account-username').fill(ordinary);await page.locator('#account-password').fill(fixture.adminPassword);await page.locator('#account-confirm').fill(fixture.adminPassword);await page.getByRole('button',{name:'创建账号',exact:true}).click();
  await page.getByRole('button',{name:'钱包与账户',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'账户管理',exact:true}).count(),0);
  const ordinaryAccount=(await api('/api/account')).body.user;assert.equal(ordinaryAccount.username,ordinary);
  const ordinaryId=ordinaryAccount.id.slice('transight:'.length);assert.notEqual(ordinaryId,seed.adminUserId);
  const forged={Cookie:'forged-cookie',Origin:'https://forged.invalid'};
  const beforeForbidden=fixture.snapshot();assert.equal((await api('/api/admin/accounts',undefined,forged)).status,403);
  assert.equal((await api(`/api/admin/accounts/${ordinaryId}/credit`,{amountMicros:1_000_000,reason:'Synthetic forbidden credit',idempotencyKey:randomUUID()},forged)).status,403);
  assert.equal((await api(approval.path,{...approval.payload,idempotencyKey:randomUUID()},forged)).status,403);
  assert.equal(fixture.snapshot().ledgerRows,beforeForbidden.ledgerRows);assert.equal(fixture.snapshot().auditRows,beforeForbidden.auditRows);
  checked('original account registration has no admin entry and forged renderer headers cannot credit or review funds');
  await page.evaluate(()=>{history.pushState({},'','/admin');window.dispatchEvent(new Event('transight:native-route'));});
  await page.getByRole('alert').filter({hasText:'没有管理权限'}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'手动调整余额',exact:true}).count(),0);assert.equal(await page.getByRole('heading',{name:'账户余额与用量',exact:true}).count(),0);
  checked('a direct native admin route also receives the real original HTTP 403 and shows no administrative data');
  await openWallet();await page.getByText('¥0.00',{exact:true}).first().waitFor();
  const ordinaryRef='SYNTHETIC-ORDINARY-'+randomUUID();const ordinaryTopup=await submitRecharge('0.50',ordinaryRef);
  const ordinaryWallet=(await api('/api/wallet')).body;assert.equal(ordinaryWallet.balanceMicros,0);assert.deepEqual(ordinaryWallet.recentLedger,[]);assert.deepEqual(ordinaryWallet.recentUsage,[]);
  assert.equal(fixture.snapshot().wallets.find(row=>row.owner_id===ordinaryId).balance,0);
  checked('ordinary original wallet remains isolated with zero balance after a pending recharge');
  await api('/api/auth/sign-out',{});await home();await page.getByRole('button',{name:'登录账户',exact:true}).click();
  await page.locator('#account-username').fill(fixture.adminUsername);await page.locator('#account-password').fill(fixture.adminPassword);await page.getByRole('button',{name:'登录并继续阅读',exact:true}).click();await page.getByRole('button',{name:'账户管理',exact:true}).waitFor();
  adminData=await adminRows();assert.equal(adminData.recharges.find(row=>row.id===ordinaryTopup).owner_id,ordinaryId);assert.equal(adminData.recharges.find(row=>row.id===ordinaryTopup).status,'pending');
  await openAdmin();await page.getByLabel('调整或核验原因').fill('Synthetic ordinary topup rejected by original administrator');await pendingButton(ordinaryTopup,'reject').click();
  assert.equal((await operationFor(`/api/admin/recharges/${ordinaryTopup}/reject`)).status,200);
  assert.equal((await adminRows()).recharges.find(row=>row.id===ordinaryTopup).status,'rejected');
  assert.equal(fixture.snapshot().wallets.find(row=>row.owner_id===ordinaryId).balance,0);assert.equal(fixture.snapshot().ledgerRows,creditedSnapshot.ledgerRows);
  checked('the original administrator sees the same ordinary topup and rejects it without cross-account balance changes');
  const safeSnapshot=fixture.snapshot();assert.equal(safeSnapshot.adminRoles.length,1);
  writeReport({status:'PASS',checks,snapshot:safeSnapshot,nativePageOrigin:new URL(page.url()).origin,isolatedRuntimeDirectory:runtime,expectedAdminBalanceMicros:2_300_000,usageScope:'Original usage API and empty-state UI; no synthetic AI usage records were fabricated',realPayment:false,realUserDatabase:false,deliveryBinary:false});
  console.log('PASS real Windows WebView2/Tauri original-account and single-ledger integration');
} catch(error) {
  writeReport({status:'FAIL',error:error instanceof Error?error.message:String(error)});throw error;
} finally {
  if(browser)await browser.close().catch(()=>{});
  if(child && child.exitCode===null)child.kill();
  if(fixture)await fixture.close();
}
