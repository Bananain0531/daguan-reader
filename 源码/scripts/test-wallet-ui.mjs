import assert from 'node:assert/strict';
import fs from 'node:fs';
fs.mkdirSync('tmp/wallet-ui',{recursive:true});
const {chromium}=await import('file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
const page=await browser.newPage();let qr=false,denied=false;
const wallet={balanceMicros:5000000,heldMicros:1000000,availableMicros:4000000,billingEnabled:true,pricingVersion:'test',recentUsage:[],recentLedger:[],recharge:{qrUrl:null,instructions:'测试核验说明'}};
await page.route('**/api/wallet',r=>r.fulfill({json:{...wallet,recharge:{...wallet.recharge,qrUrl:qr?'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>':null}}}));
await page.route('**/api/wallet/recharge-preview?*',r=>{const amount=Number(new URL(r.request().url()).searchParams.get('amountMicros'));return r.fulfill({json:{amount,fee_policy_version:'8%-v1',fee_basis_points:800,fee_amount:amount*0.08,net_amount:amount*0.92}});});
await page.route('**/api/wallet/recharges',r=>r.fulfill({status:201,json:{status:'pending'}}));
await page.route('**/api/admin/accounts',r=>r.fulfill(denied?{status:403,json:{error:'Forbidden'}}:{json:{accounts:[{id:'test',username:'reader',balanceMicros:5000000}],recharges:[]}}));
await page.route('**/api/admin/accounts/test/usage',r=>r.fulfill({json:wallet}));
await page.goto('http://127.0.0.1:5175/wallet');await page.getByText('收款二维码尚未配置',{exact:false}).waitFor();assert.equal(await page.getByRole('button',{name:'提交人工核验'}).isDisabled(),true);await page.screenshot({path:'tmp/wallet-ui/qr-unconfigured.png',fullPage:true});
qr=true;await page.reload();await page.getByLabel('支付毛额 / 赠额（人民币元）').fill('10');await page.getByLabel('交易参考号').fill('mock-only');await page.getByRole('button',{name:'提交人工核验'}).click();await page.getByRole('status').filter({hasText:'待人工核验'}).waitFor();await page.screenshot({path:'tmp/wallet-ui/pending.png',fullPage:true});
await page.goto('http://127.0.0.1:5175/admin');await page.getByRole('button',{name:'查看 reader 用量'}).click();await page.getByRole('heading',{name:'账户详情 · test'}).waitFor();await page.getByText('余额 ¥5.00 · 可用 ¥4.00').waitFor();await page.screenshot({path:'tmp/wallet-ui/admin-usage.png',fullPage:true});
denied=true;await page.reload();await page.getByRole('alert').filter({hasText:'没有管理权限'}).waitFor();assert.equal(await page.getByRole('heading',{name:'账户余额与用量'}).count(),0);
console.log('PASS: QR未配置禁用；充值pending；账户usage drilldown；403隐藏管理数据。仅mock API。');
}finally{await browser.close();}
