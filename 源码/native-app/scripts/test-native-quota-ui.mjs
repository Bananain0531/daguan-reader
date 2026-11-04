// Exercise the actual App route and quota UI against an isolated original ledger.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {startOriginalServiceFixture} from './native-original-service-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readerRoot = fs.existsSync(path.join(root, '../reader-source/components'))
  ? path.resolve(root, '../reader-source')
  : path.resolve(root, '..');
const normalize = value => value.replaceAll('\\', '/');
const readerFiles = ['reader', 'chinese-reader', 'research-reader'].map(name => normalize(path.join(readerRoot, 'components', name + '.tsx')));
const mocks = {
  [normalize(path.join(readerRoot, 'components/reading-preferences-provider.tsx'))]: 'export default function Provider({children}) {return children;}',
  [normalize(path.join(readerRoot, 'lib/local-data/disk-library.ts'))]: "export const getDiskLibraryState=()=>({status:'ready',id:'synthetic-library'});export const subscribeDiskLibrary=()=>()=>{};",
  [normalize(path.join(readerRoot, 'components/library-backup-status.tsx'))]: 'export function noteBackupChange() {}',
  [normalize(path.join(root, 'src/native-folder.ts'))]: 'export async function selectNativeFolderLibrary(){return null;}',
  [normalize(path.join(root, 'src/native-onboarding.tsx'))]: "export function NativeLibraryStep({onReady}){return <button onClick={()=>onReady({id:'synthetic-library',name:'Synthetic library',kind:'folder'})}>Select synthetic library</button>}",
};
const plugin = {
  name: 'synthetic-quota-ui',
  enforce: 'pre',
  configureServer(server) {
    server.middlewares.use('/fixture.html', async (_req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end(await server.transformIndexHtml('/fixture.html', '<div id="root"></div><script type="module" src="/quota-fixture.tsx"></script>'));
    });
  },
  resolveId(id) {if (id === '/quota-fixture.tsx') return id;},
  load(id) {
    if (id === '/quota-fixture.tsx') return "import React from 'react';import {createRoot} from 'react-dom/client';import App from '/src/App.tsx';import {installLocalApiBoundary} from '/src/native-api.ts';import '@reader/app/globals.css';import '/src/native.css';installLocalApiBoundary();createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);";
    const key = normalize(id.split('?')[0]);
    if (readerFiles.includes(key)) return "import Menu from '/src/adapters/account-menu.tsx';export default function Reader({account}){return <main><h2>Synthetic bookshelf</h2>{account&&<Menu account={account} disabled={false} beforeSignOut={async()=>true}/>}</main>}";
    return mocks[key];
  },
};
const target = 'synthetic-quota-user-30';
const requests = [], errors = [];
const pass = name => console.log('PASS ' + name);
let fixture, server, browser;
try {
  fixture = await startOriginalServiceFixture({
    routeFactory: async ({env, db}) => {
      env.APP_SERVICE_MODE = 'live';
      const insert = db.prepare('INSERT INTO transight_auth_users (id, username, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
      for (let i = 1; i <= 30; i++) {
        const suffix = String(i).padStart(2, '0'), now = Date.now();
        insert.run('synthetic-quota-user-' + suffix, 'synthetic_quota_' + suffix, '合成额度用户 ' + suffix, 'synthetic-' + suffix + '@example.invalid', now, now);
      }
      return {
        legacyMode() {delete env.APP_SERVICE_MODE;},
        adjustCount() {
          return db.prepare('SELECT COUNT(*) AS n FROM billing_ledger WHERE owner_id=?').get(target).n;
        },
        reserve() {
          const now = Date.now();
          db.prepare("INSERT INTO billing_reservations (id, owner_id, request_id, model, price_json, reserved_amount, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)")
            .run('synthetic-quota-reservation', target, 'synthetic-quota-request', 'synthetic-raw-model', '{}', 2_000_000, now, now);
        },
      };
    },
  });
  const jar = new Map();
  let loseCreditReceipt = false, rendererNetwork = 0;
  const call = async (args, cookies = jar) => {
    const body = args.body === undefined ? undefined : JSON.parse(args.body);
    const response = await fetch(fixture.origin + args.path, {
      method: args.method, redirect: 'error',
      headers: {Origin: fixture.origin, 'Content-Type': 'application/json', Cookie: Array.from(cookies, ([name, value]) => name + '=' + value).join('; ')},
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';', 1)[0], index = pair.indexOf('=');
      cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    requests.push({path: args.path, method: args.method, key: body?.idempotencyKey});
    const data = await response.json();
    if (data && typeof data === 'object') {
      delete data.token;
      if (data.session) delete data.session.token;
    }
    if (loseCreditReceipt && args.path.endsWith('/credit') && response.ok) {
      loseCreditReceipt = false;
      throw Error('Synthetic reply lost after ledger commit');
    }
    return {status: response.status, body: JSON.stringify(data), contentType: 'application/json'};
  };
  server = await createServer({root, configFile: path.join(root, 'vite.config.ts'), plugins: [plugin], server: {host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null}, logLevel: 'error'});
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const context = await browser.newContext();
  await context.route('**/api/**', route => {rendererNetwork++;return route.abort();});
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('__quotaIPC', async (command, args) => {
    if (command === 'account_service_status') return {configured: true, origin: fixture.origin, sessionPersistence: 'process'};
    if (command === 'account_service_cancel') return {cancelled: true};
    if (command === 'account_service_request') return call(args);
    throw Error('Unexpected synthetic command: ' + command);
  });
  await page.addInitScript(() => {window.__TAURI_INTERNALS__ = {invoke: (command, args) => window.__quotaIPC(command, args)};});
  await page.goto(origin + '/fixture.html');
  await page.locator('#account-username').fill(fixture.adminUsername);
  await page.locator('#account-password').fill(fixture.adminPassword);
  await page.getByRole('button', {name:'登录并继续阅读', exact:true}).click();
  await page.getByRole('button', {name:'Select synthetic library'}).click();

  const menu = async name => {
    await page.getByRole('button', {name:'打开账号菜单'}).click();
    await page.getByRole('menuitem', {name, exact:true}).click();
  };
  await menu('用户管理');
  await page.getByRole('heading', {name:'用户管理'}).waitFor();
  await page.getByText('1 / 2 页 · 31 位用户').waitFor();
  await page.getByRole('button', {name:'下一页'}).click();
  await page.getByText('2 / 2 页 · 31 位用户').waitFor();
  await page.getByRole('searchbox', {name:'搜索账号或昵称'}).fill('合成额度用户 30');
  await page.getByRole('button', {name:'搜索', exact:true}).click();
  const row = page.getByRole('row', {name:/synthetic_quota_30/});
  await row.waitFor();
  assert.equal(await page.getByRole('row').count(), 2);
  assert.ok(requests.some(item => decodeURIComponent(item.path).includes('合成额度用户+30')));
  assert.equal(requests.some(item => item.path === '/api/admin/reconciliations'), false);
  pass('actual account menu reaches paginated admin search, including a Chinese nickname');

  const dialog = page.getByRole('dialog');
  const more = async (targetRow, name) => {
    await targetRow.getByRole('button', {name:/更多操作/}).click();
    await page.getByRole('menuitem', {name, exact:true}).click();
  };
  await row.getByRole('button', {name:'发放额度', exact:true}).click();
  await dialog.getByLabel('金额（元）').fill('10');
  await dialog.getByLabel('原因', {exact:true}).selectOption('活动赠送');
  await dialog.getByRole('button', {name:'下一步'}).click();
  assert.match(await dialog.innerText(), /synthetic_quota_30/);
  assert.match(await dialog.innerText(), /¥10\.00/);
  loseCreditReceipt = true;
  await dialog.locator('form').evaluate(form => {
    for (let i = 0; i < 2; i++) form.dispatchEvent(new Event('submit', {bubbles:true,cancelable:true}));
  });
  await dialog.getByRole('button', {name:'重试确认'}).waitFor();
  await dialog.getByRole('button', {name:'暂时关闭'}).click();
  await page.getByRole('button', {name:'查看待确认操作'}).click();
  await dialog.getByRole('button', {name:'重试确认'}).click();
  await page.getByText('synthetic_quota_30已完成发放额度，可用额度 ¥10.00。').waitFor();
  const creditCalls = requests.filter(item => item.path === '/api/admin/accounts/' + target + '/credit');
  assert.equal(creditCalls.length, 2);
  assert.equal(creditCalls[0].key, creditCalls[1].key);
  assert.equal(fixture.extension.adjustCount(), 1);
  pass('duplicate confirm and lost receipt use one real credit ledger operation');

  await more(row, '收回额度');
  await dialog.getByLabel('金额（元）').fill('9');
  await dialog.getByRole('button', {name:'下一步'}).click();
  fixture.extension.reserve();
  await dialog.getByRole('button', {name:'确认收回额度'}).click();
  await dialog.getByRole('alert').filter({hasText:'可用额度不足'}).waitFor();
  assert.equal(fixture.extension.adjustCount(), 1);
  await dialog.getByRole('button', {name:'刷新额度'}).click();
  await row.getByText('¥8.00').waitFor();
  await more(row, '收回额度');
  await dialog.getByText('最多可收回 ¥8.00').waitFor();
  await dialog.getByLabel('金额（元）').fill('3');
  await dialog.getByRole('button', {name:'下一步'}).click();
  await dialog.getByRole('button', {name:'确认收回额度'}).click();
  await page.getByText('synthetic_quota_30已完成收回额度，可用额度 ¥5.00。').waitFor();
  assert.equal(fixture.extension.adjustCount(), 2);
  pass('stale UI cannot reclaim an active hold, and successful reclaim writes one real reversal');

  await more(row, '查看记录');
  await dialog.getByText('管理员收回', {exact:true}).waitFor();
  await dialog.getByText('−¥3.00', {exact:true}).waitFor();
  await dialog.getByText('处理中', {exact:true}).waitFor();
  assert.doesNotMatch(await dialog.innerText(), /synthetic-raw-model|reserved_amount|owner_id/);
  await page.keyboard.press('Escape');
  await page.getByText('异常记录', {exact:true}).click();
  await page.getByText('暂无待核对记录', {exact:true}).waitFor();
  assert.ok(requests.some(item => item.path === '/api/admin/reconciliations'));
  pass('admin records use Chinese labels and exception reconciliation remains available on demand');

  const lifecycleUser = 'lifecycle_reader_fixture';
  const oldPassword = 'synthetic-test-original-42';
  const newPassword = 'synthetic-test-replacement-84';
  const oldJar = new Map();
  const signUp = await call({path:'/api/auth/sign-up/username', method:'POST', body:JSON.stringify({username:lifecycleUser,password:oldPassword})}, oldJar);
  assert.equal(signUp.status, 200);
  const accountRead = {path:'/api/account', method:'GET'};
  assert.ok(JSON.parse((await call(accountRead, oldJar)).body).user);
  await page.getByRole('searchbox').fill(lifecycleUser);
  await page.getByRole('button', {name:'搜索', exact:true}).click();
  const lifecycleRow = page.getByRole('row', {name:new RegExp(lifecycleUser)});
  await lifecycleRow.waitFor();
  await more(lifecycleRow, '重置密码');
  await dialog.getByRole('button', {name:'生成临时密码'}).click();
  const temporary = await dialog.getByRole('textbox', {name:'临时密码', exact:true}).inputValue();
  assert.ok(temporary.length >= 10);
  assert.equal(JSON.parse((await call(accountRead, oldJar)).body).user, null);
  await dialog.getByRole('button', {name:'完成'}).click();
  await lifecycleRow.getByText('待修改密码').waitFor();

  const userJar = new Map();
  const user = await context.newPage();
  user.on('pageerror', error => errors.push(error.message));
  await user.exposeFunction('__quotaIPC', async (command, args) => {
    if (command === 'account_service_status') return {configured: true, origin: fixture.origin, sessionPersistence: 'process'};
    if (command === 'account_service_cancel') return {cancelled: true};
    if (command === 'account_service_request') return call(args, userJar);
    throw Error('Unexpected synthetic user command: ' + command);
  });
  await user.addInitScript(() => {window.__TAURI_INTERNALS__ = {invoke: (command, args) => window.__quotaIPC(command, args)};});
  await user.goto(origin + '/fixture.html');
  await user.locator('#account-username').fill(lifecycleUser);
  await user.locator('#account-password').fill(temporary);
  await user.getByRole('button', {name:'登录并继续阅读'}).click();
  await user.getByRole('heading', {name:'设置新密码'}).waitFor();
  assert.equal(JSON.parse((await call(accountRead, userJar)).body).user, null);
  await user.locator('#account-password').fill(newPassword);
  await user.locator('#account-confirm').fill(newPassword);
  await user.getByRole('button', {name:'保存新密码'}).click();
  await user.getByText('密码已更新，请用新密码登录。').waitFor();
  await user.locator('#account-password').fill(newPassword);
  await user.getByRole('button', {name:'登录并继续阅读'}).click();
  await user.getByRole('button', {name:'Select synthetic library'}).click();
  await user.getByRole('heading', {name:'Synthetic bookshelf'}).waitFor();
  pass('an administrator can reset a real credential and the user must set a new password before signing in');

  await page.getByRole('button', {name:'搜索', exact:true}).click();
  await lifecycleRow.getByText('正常', {exact:true}).waitFor();
  await more(lifecycleRow, '查看记录');
  await dialog.getByText('重置密码', {exact:true}).waitFor();
  assert.equal((await dialog.innerText()).includes(temporary), false);
  await page.keyboard.press('Escape');
  await more(lifecycleRow, '注销账号');
  const confirmClosure = dialog.getByRole('button', {name:'确认注销'});
  assert.equal(await confirmClosure.isDisabled(), true);
  await dialog.getByRole('textbox', {name:'确认账号'}).fill(lifecycleUser);
  await confirmClosure.click();
  await page.getByText('账号已注销。', {exact:true}).waitFor();
  assert.equal(JSON.parse((await call(accountRead, userJar)).body).user, null);
  await user.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await user.getByRole('button', {name:'打开账号菜单'}).waitFor({state:'hidden'});
  await user.getByRole('heading', {name:'Synthetic bookshelf'}).waitFor();
  await user.close();
  pass('account closure requires exact confirmation, revokes the session and keeps the current local bookshelf open');

  await page.getByRole('button', {name:'返回本地书架'}).click();
  await menu('我的额度');
  await page.getByRole('heading', {name:'我的额度'}).waitFor();
  await page.getByText('管理员发放', {exact:true}).waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /交易参考号|充值手续费|deepseek|微元|owner_id/);
  assert.equal(await page.locator('main img').count(), 0);
  assert.equal(requests.some(item => item.path.startsWith('/api/wallet/recharges') || item.path.startsWith('/api/wallet/recharge-preview')), false);
  assert.equal(rendererNetwork, 0);
  assert.deepEqual(errors, []);
  pass('user quota route shows balance and readable records without QR or payment requests');

  fixture.extension.legacyMode();
  await page.getByRole('button', {name:'返回本地书架'}).click();
  await menu('用户管理');
  await page.getByText('后台升级后可收回额度。', {exact:true}).waitFor();
  await page.getByRole('searchbox', {name:'搜索账号或昵称'}).fill('合成额度用户 30');
  await page.getByRole('button', {name:'搜索', exact:true}).click();
  await row.waitFor();
  assert.equal(await row.getByRole('button', {name:'收回', exact:true}).isDisabled(), true);
  await row.getByRole('button', {name:'发放', exact:true}).click();
  await dialog.getByLabel('金额（元）').fill('1');
  await dialog.getByRole('button', {name:'下一步'}).click();
  await dialog.getByRole('button', {name:'确认发放额度'}).click();
  await page.getByText('synthetic_quota_30已完成发放额度。', {exact:true}).waitFor();
  await row.getByText('¥6.00', {exact:true}).waitFor();
  assert.equal(fixture.extension.adjustCount(), 3);
  assert.equal(rendererNetwork, 0);
  assert.deepEqual(errors, []);
  pass('older backend can still search users and credit, with reclaim disabled until upgrade');
} finally {
  await browser?.close();
  await server?.close();
  await fixture?.close();
}
