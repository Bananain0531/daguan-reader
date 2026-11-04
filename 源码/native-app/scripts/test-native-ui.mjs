// UI/bridge regression with an explicit synthetic account-service IPC mock.
// Not an installed-App, real backend, payment or native credential integration test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const modulePath = process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const origin = process.env.TRANSIGHT_NATIVE_TEST_ORIGIN || 'http://127.0.0.1:1420';
const out = path.resolve('test-results/native-ui');
fs.mkdirSync(out, {recursive: true});
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({status: 'RUNNING', scope: 'Unified account-service UI regression; previous device-lock evidence superseded'}) + '\n');
const checks = [], errors = [];
let apiNetworkAttempts = 0;
const syntheticPassword = 'SYNTHETIC-NOT-A-REAL-PASSWORD-2026';
let browser;
async function check(name, action) {await action();checks.push({name, status: 'PASS'});console.log('PASS ' + name);}
async function context(options = {}) {
  const value = await browser.newContext(options);
  await value.addInitScript(() => {localStorage.setItem('transight:library-guide-seen','1');window.__swRegistrationCount = 0;if (navigator.serviceWorker) {const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);navigator.serviceWorker.register = (...args) => {window.__swRegistrationCount++;return register(...args);};}});
  await value.route('**/api/**', async route => {apiNetworkAttempts++;await route.fulfill({status: 418, contentType: 'application/json', body: '{"error":"Unexpected renderer API network request"}'});});
  return value;
}
async function mockService(context, configured = true) {
  await context.addInitScript(({configured}) => {
    const state = {configured, loggedIn: false, adminAllowed: false, balanceMicros: 1_200_000, requests: [], commands: [], cancels: [], failLogin: false, delayWallet: false, lastRememberMe: null, authDelayMs: 80, authSettled: 0, streamPlans: [], streams: {}, streamOpened: [], streamReads: [], streamCompleted: [], activeReads: 0, maxActiveReads: 0};
    window.__serviceMock = state;
    const user = () => state.loggedIn ? {id: 'transight:synthetic-existing-account', name: '合成原有账号', email: null, username: '3116776691', provider: 'transight', emailVerified: false} : null;
    const result = (data, status = 200) => ({status, body: JSON.stringify(data), contentType: 'application/json'});
    window.__TAURI_INTERNALS__ = {invoke: async (command, args) => {
      state.commands.push(command);
      if (command === 'native_close_ready' || command === 'native_close_finish') return;
      if (command === 'account_service_status') return {configured: state.configured, origin: state.configured ? 'https://synthetic-account.invalid' : null, sessionPersistence: 'process'};
      if (command === 'native_update_status') return {configured: false, currentVersion: '0.1.0', platform: 'windows-x86_64', channel: 'stable', dataVersion: 1, installationSupported: false, message: 'Synthetic unconfigured release source'};
      if (command === 'account_service_cancel') {state.cancels.push(args.requestId);delete state.streams[args.requestId];return;}
      if (command === 'account_service_stream_open') {
        state.requests.push({path: args.path, method: args.method, requestId: args.requestId});
        state.streamOpened.push(args.requestId);
        const plan = state.streamPlans.shift() || {chunks: []};
        if (plan.openDelayMs) await new Promise(resolve => setTimeout(resolve, plan.openDelayMs));
        if (state.cancels.includes(args.requestId)) throw {message: 'Synthetic open cancelled'};
        state.streams[args.requestId] = {plan, index: 0};
        return {status: plan.status || 200, contentType: plan.contentType || 'application/x-ndjson; charset=utf-8'};
      }
      if (command === 'account_service_stream_read') {
        const stream = state.streams[args.requestId];
        if (!stream || state.cancels.includes(args.requestId)) throw {message: 'Synthetic stream cancelled'};
        state.streamReads.push(args.requestId);state.activeReads++;state.maxActiveReads = Math.max(state.maxActiveReads, state.activeReads);
        try {
          if (stream.plan.readDelayMs) await new Promise(resolve => setTimeout(resolve, stream.plan.readDelayMs));
          if (state.cancels.includes(args.requestId)) throw {message: 'Synthetic stream cancelled'};
          if (stream.plan.errorAfterReads === stream.index) throw {message: '合成流读取失败'};
          const chunk = stream.plan.chunks[stream.index++];
          if (!chunk) {delete state.streams[args.requestId];state.streamCompleted.push(args.requestId);return {done: true};}
          return {done: false, chunk};
        } finally {state.activeReads--;}
      }
      if (command !== 'account_service_request') throw {message: 'Unexpected device identity command'};
      state.requests.push({path: args.path, method: args.method, requestId: args.requestId});
      const pathname = new URL(args.path, 'https://synthetic-account.invalid').pathname;
      if (pathname === '/api/account') return result({mode: 'transight', user: user(), emailEnabled: false, legacy: {books: 2, favorites: 1}});
      if (pathname === '/api/auth/get-session') return result(state.loggedIn ? {user: {id: 'synthetic-existing-account'}} : null);
      if (pathname === '/api/analysis/provider') return result({connection: {source: 'platform', configured: true, model: 'synthetic-model', hasKey: false, revision: 'synthetic-revision-v1', platformConfigured: true}});
      if (pathname.startsWith('/api/auth/sign-in/') || pathname === '/api/auth/sign-up/username') {
        state.lastRememberMe = JSON.parse(args.body).rememberMe ?? null;
        await new Promise(resolve => setTimeout(resolve, state.authDelayMs));
        state.authSettled++;
        if (state.cancels.includes(args.requestId)) throw {message: 'Synthetic native request cancelled'};
        if (state.failLogin) {state.failLogin = false;return result({code: 'INVALID_USERNAME_OR_PASSWORD'}, 401);}
        state.loggedIn = true;return result({user: {id: 'synthetic-existing-account'}});
      }
      if (pathname === '/api/auth/sign-out') {state.loggedIn = false;return result({success: true});}
      if (pathname.startsWith('/api/admin/') && !state.loggedIn) return result({error: 'Authentication required'}, 401);
      if (pathname.startsWith('/api/admin/') && !state.adminAllowed) return result({error: 'Forbidden'}, 403);
      if (pathname === '/api/admin/accounts') return result({accounts: [{id: 'synthetic-existing-account', username: '3116776691', name: '合成原有账号', balanceMicros: state.balanceMicros, heldMicros: 200_000}], recharges: []});
      if (pathname === '/api/admin/reconciliations') return result({reservations: []});
      if (/^\/api\/admin\/accounts\/[^/]+\/credit$/.test(pathname)) {const data = JSON.parse(args.body);state.balanceMicros += data.amountMicros;return result({ok: true});}
      if (pathname === '/api/wallet/recharge-preview') {
        const amount = Number(new URL(args.path, 'https://synthetic-account.invalid').searchParams.get('amountMicros'));
        return result({amount, fee_policy_version:'8%-v1', fee_basis_points:800, fee_amount:amount * 800 / 10000, net_amount:amount * 9200 / 10000});
      }
      if (pathname === '/api/wallet') {
        if (state.delayWallet) return new Promise(() => {});
        if (!state.loggedIn) return result({error: 'Authentication required'}, 401);
        return result({balanceMicros: state.balanceMicros, heldMicros: 200_000, availableMicros: state.balanceMicros - 200_000, billingEnabled: false, pricingVersion: 'synthetic-only', recentUsage: [], recentLedger: [], recharge: {qrUrl: null, instructions: '合成服务尚未配置收款图片'}});
      }
      return result({error: 'Not implemented by synthetic mock'}, 404);
    }};
  }, {configured});
}
async function requests(page, path) {return page.evaluate(path => window.__serviceMock.requests.filter(value => value.path === path).length, path);}
async function go(page, path) {await page.evaluate(path => {history.pushState({}, '', path);window.dispatchEvent(new Event('transight:native-route'));}, path);}
async function assertNoCredentialLeak(page) {assert.equal(await page.evaluate(secret => JSON.stringify({...localStorage, ...sessionStorage}).includes(secret), syntheticPassword), false);}
async function enterEnglish(page) {
  await page.locator('.reader-app-header, .library-access-actions').first().waitFor();
  if (await page.locator('.library-access-actions').isVisible()) await page.locator('.library-access-actions button').last().click();
  await page.locator('.reader-app-header').waitFor();
}

async function openSettings(page) {await page.getByRole('button',{name:'更多操作',exact:true}).click();await page.getByRole('menuitem',{name:'App 设置与更新',exact:true}).click();}

try {
  const {chromium} = await import(modulePath.startsWith('file:') ? modulePath : pathToFileURL(path.resolve(modulePath)).href);
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const preview = await context({viewport: {width: 1366, height: 900}}), page = await preview.newPage();
  await page.goto(origin);
  await check('startup opens the original bookshelf without a custom home or another administrator', async () => {
    await enterEnglish(page);assert.equal(await page.locator('.native-home,.native-reader-toolbar,.native-mode-cards').count(),0);
    assert.equal(await page.getByText('设置本机管理员', {exact: true}).count(), 0);
    assert.equal(await page.locator('input[type=password]').count(), 0);
    const css=fs.readFileSync(path.resolve('src/native.css'),'utf8');assert.doesNotMatch(css,/(?:^|[}\n])\s*(?::root|body|button|input|a)(?:[\s,{.:#[])/);assert.doesNotMatch(css,/native-home|native-onboarding|native-reader-toolbar/);
    assert.equal(await page.locator('.reader-app-header').count(),1);
    await page.screenshot({path: path.join(out, 'guest-home-desktop.png'), fullPage: true});
  });
  await check('unconfigured account screen reuses original UI but disables real credentials', async () => {
    await page.getByRole('link', {name: '登录 AI 服务', exact: true}).click();
    await page.getByRole('heading', {name: '欢迎回来', exact: true}).waitFor();
    assert.equal(await page.locator('#account-username').isDisabled(), true);
    assert.equal(await page.locator('#account-password').isDisabled(), true);
    assert.equal(await page.getByRole('button', {name: '登录并继续阅读', exact: true}).isDisabled(), true);
    await page.screenshot({path: path.join(out, 'unconfigured-original-login-desktop.png'), fullPage: true});
  });
  await check('unconfigured or unsupported APIs never leave the renderer', async () => {
    const results = await page.evaluate(async () => {const values = [];for (const url of ['/api/wallet', '/api/assist/v2', 'https://old-reader.invalid/api/admin/accounts', '/api/wallet?redirect=https://old-reader.invalid']) {const response = await fetch(url);values.push({status: response.status, code: (await response.json()).code});}return values;});
    assert.deepEqual(results.map(value => value.status), [503, 503, 503, 503]);
    assert.equal(results[0].code, 'native_service_unconfigured');assert.equal(results[1].code, 'native_service_unsupported');assert.equal(results[2].code, 'native_service_unsupported');assert.equal(apiNetworkAttempts, 0);
  });
  await check('three original reading modes remain SPA routes while offline', async () => {
    await page.getByRole('button', {name: '返回本机书架', exact: true}).click();
    await enterEnglish(page);
    const marker = await page.evaluate(() => {window.__spaMarker = crypto.randomUUID();return window.__spaMarker;});
    await preview.setOffline(true);
    await page.getByRole('link', {name: '中文阅读', exact: true}).click();await page.waitForURL('**/chinese');await page.locator('.chinese-app').waitFor();
    await page.getByRole('link', {name: '科研阅读', exact: true}).click();await page.waitForURL('**/research');await page.locator('.research-app').waitFor();
    assert.equal(await page.evaluate(() => window.__spaMarker), marker);
    await preview.setOffline(false);
  });
  await preview.close();

  const notConfigured = await context();await mockService(notConfigured, false);const unconfiguredPage = await notConfigured.newPage();await unconfiguredPage.goto(origin);
  await check('unconfigured native bridge makes no account request or device identity call', async () => {
    await enterEnglish(unconfiguredPage);await unconfiguredPage.getByRole('link', {name: '登录 AI 服务', exact: true}).click();
    assert.equal(await unconfiguredPage.locator('#account-password').isDisabled(), true);
    assert.equal(await unconfiguredPage.evaluate(() => window.__serviceMock.requests.length), 0);
    assert.equal(await unconfiguredPage.evaluate(() => window.__serviceMock.commands.some(value => ['native_status','initialize_admin','login_admin','logout_admin'].includes(value))), false);
    assert.equal(await unconfiguredPage.evaluate(async () => (await fetch('/api/assist/v2', {method: 'POST', body: '{"stream":true}'})).status), 503);
    assert.equal(await unconfiguredPage.evaluate(() => window.__serviceMock.streamOpened.length), 0);
  });
  await check('native offline preparation never registers the old website service worker', async () => {
    await unconfiguredPage.getByRole('button', {name: '返回本机书架', exact: true}).click();await enterEnglish(unconfiguredPage);await unconfiguredPage.getByRole('button', {name: '更多操作', exact: true}).click();await unconfiguredPage.getByRole('menuitem', {name: '本机资料与备份', exact: true}).click();await unconfiguredPage.getByRole('button', {name: '准备离线阅读', exact: true}).click();await unconfiguredPage.getByText('离线阅读资源已准备完成。', {exact: true}).waitFor();assert.equal(await unconfiguredPage.evaluate(() => window.__swRegistrationCount), 0);
  });
  await notConfigured.close();

  const configured = await context({viewport: {width: 1366, height: 900}});await mockService(configured);const accountPage = await configured.newPage();await accountPage.goto(origin);
  await accountPage.getByRole('link', {name: '登录 AI 服务', exact: true}).click();
  await accountPage.getByRole('heading', {name: '欢迎回来', exact: true}).waitFor();
  await check('original sign-in rejects errors, clears the password and prevents duplicate posts', async () => {
    assert.equal(await accountPage.getByRole('checkbox', {name: '保持登录', exact: true}).count(), 0);
    await accountPage.evaluate(() => {window.__serviceMock.failLogin = true;});
    await accountPage.locator('#account-username').fill('3116776691');await accountPage.locator('#account-password').fill(syntheticPassword);
    const before = await requests(accountPage, '/api/auth/sign-in/username');
    await accountPage.locator('.account-form-panel form').evaluate(form => {form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));});
    await accountPage.getByText('账号或密码不正确，请重新输入。', {exact: true}).waitFor();
    assert.equal(await requests(accountPage, '/api/auth/sign-in/username'), before + 1);
    assert.equal(await accountPage.locator('#account-password').inputValue(), '');await assertNoCredentialLeak(accountPage);
    assert.equal(await accountPage.evaluate(() => window.__serviceMock.lastRememberMe), false);
  });
  await check('existing service account identity is reused without username-based admin access', async () => {
    await accountPage.locator('#account-password').fill(syntheticPassword);await accountPage.getByRole('button', {name: '登录并继续阅读', exact: true}).click();
    await enterEnglish(accountPage);await accountPage.getByRole('button', {name: '打开账号菜单', exact: true}).waitFor();
    assert.equal(await accountPage.getByRole('button', {name: '账户管理', exact: true}).count(), 0);
    await assertNoCredentialLeak(accountPage);
  });
  await check('original admin screen displays backend 403 without a local permission grant', async () => {
    await go(accountPage, '/admin');await accountPage.getByText('没有管理权限', {exact: true}).waitFor();assert.equal(await accountPage.getByRole('button', {name: '记录余额调整', exact: true}).count(), 0);
    await accountPage.getByRole('button', {name: '返回本机书架', exact: true}).click();
  });
  await check('original wallet uses service balance and does not substitute the local QR asset', async () => {
    await accountPage.getByRole('button', {name: '打开账号菜单', exact: true}).click();await accountPage.getByRole('menuitem', {name: '钱包与充值', exact: true}).click();await accountPage.locator('.wallet-balances').waitFor();
    assert.equal(await accountPage.locator('.wallet-balances').innerText().then(text => text.includes('¥1.20')), true);
    assert.equal(await accountPage.getByRole('img', {name: '管理员配置的收款二维码'}).count(), 0);
    assert.equal(await accountPage.getByRole('button', {name: '提交人工核验', exact: true}).isDisabled(), true);
    const quoteBoundary = await accountPage.evaluate(async () => {
      const before=window.__serviceMock.requests.length;
      const good=await fetch('/api/wallet/recharge-preview?amountMicros=1000000');const quote=await good.json();
      const bad=[];
      for(const url of ['/api/wallet/recharge-preview?amountMicros=010000','/api/wallet/recharge-preview?amountMicros=10001','/api/wallet/recharge-preview?amountMicros=10000&amountMicros=20000','/api/wallet/recharge-preview?amountMicros=10000&x=1','/api/wallet/recharge-preview?amountMicros=%31%30%30%30%30','/api/wallet/../wallet/recharge-preview?amountMicros=10000','/api/wallet/recharge-preview?amountMicros=10000#x','/api/wallet/recharge-preview?amountMicros=10000#','/api/wallet/recharge-preview?amountMicros=10000\n']) bad.push((await fetch(url)).status);
      bad.push((await fetch('/api/wallet/recharge-preview?amountMicros=10000',{method:'POST',body:'{}'})).status);
      bad.push((await fetch('/api/wallet/recharge-preview?amountMicros=10000',{method:'GET',body:'{}'})).status);
      return {status:good.status,quote,bad,invocations:window.__serviceMock.requests.length-before};
    });
    assert.equal(quoteBoundary.status,200);assert.deepEqual(quoteBoundary.quote,{amount:1000000,fee_policy_version:'8%-v1',fee_basis_points:800,fee_amount:80000,net_amount:920000});assert.ok(quoteBoundary.bad.every(status=>status===503));assert.equal(quoteBoundary.invocations,1);
    await accountPage.screenshot({path: path.join(out, 'original-wallet-service-balance.png'), fullPage: true});
    await accountPage.getByRole('button', {name: '返回本机书架', exact: true}).click();await openSettings(accountPage);
    const image = accountPage.getByRole('img', {name: '用户准备的收款二维码图片'});assert.equal(await image.evaluate(async image => {await image.decode();return image.naturalWidth > 0;}), true);
    await accountPage.getByText('这份图片只作为 App 素材保存。实际钱包里的收款信息由账户服务配置。', {exact: true}).waitFor();await accountPage.getByRole('button', {name: '关闭', exact: true}).click();
  });
  await check('server-authorized admin and wallet share the same synthetic balance', async () => {
    await accountPage.evaluate(() => {window.__serviceMock.adminAllowed = true;window.dispatchEvent(new Event('pageshow'));});await openSettings(accountPage);await accountPage.getByRole('button', {name: '账户管理', exact: true}).waitFor();
    await accountPage.getByRole('button', {name: '账户管理', exact: true}).click();await accountPage.getByRole('heading', {name: '手动调整余额', exact: true}).waitFor();
    await accountPage.getByLabel('账户 ID', {exact: true}).fill('synthetic-existing-account');await accountPage.locator('input[inputmode=decimal]').first().fill('1.00');await accountPage.getByLabel('调整或核验原因', {exact: true}).fill('合成测试余额调整');await accountPage.getByRole('button', {name: '记录余额调整', exact: true}).click();await accountPage.getByText('余额调整已记录', {exact: true}).waitFor();
    assert.equal(await accountPage.evaluate(() => window.__serviceMock.balanceMicros), 2_200_000);
    await accountPage.getByRole('button', {name: '返回本机书架', exact: true}).click();await accountPage.getByRole('button', {name: '打开账号菜单', exact: true}).click();await accountPage.getByRole('menuitem', {name: '钱包与充值', exact: true}).click();await accountPage.locator('.wallet-balances').waitFor();
    assert.equal((await accountPage.locator('.wallet-balances').innerText()).includes('¥2.20'), true);
  });
  await check('AbortSignal cancels the pending native request and suppresses its response', async () => {
    const result = await accountPage.evaluate(async () => {window.__serviceMock.delayWallet = true;const controller = new AbortController();const pending = fetch('/api/wallet', {signal: controller.signal});controller.abort();try {await pending;return 'unexpected-success';} catch (error) {return error.name;} finally {window.__serviceMock.delayWallet = false;}});
    assert.equal(result, 'AbortError');assert.ok(await accountPage.evaluate(() => window.__serviceMock.cancels.length) > 0);
    const before = await requests(accountPage, '/api/wallet');
    const alreadyAborted = await accountPage.evaluate(async () => {const controller = new AbortController();controller.abort();try {await fetch('/api/wallet', {signal: controller.signal});return 'unexpected-success';} catch (error) {return error.name;}});
    assert.equal(alreadyAborted, 'AbortError');assert.equal(await requests(accountPage, '/api/wallet'), before);
  });
  await check('original account menu logout uses the same service session', async () => {
    await accountPage.getByRole('button', {name: '返回本机书架', exact: true}).click();await enterEnglish(accountPage);await accountPage.getByRole('button', {name: '打开账号菜单', exact: true}).click();assert.equal(await accountPage.getByRole('menuitem', {name: '导入原有本地书架', exact: true}).count(), 0);await accountPage.getByRole('menuitem', {name: '检查更新', exact: true}).click();await accountPage.getByText('发布源与验签公钥尚未配置', {exact: true}).waitFor();await accountPage.getByRole('button', {name: '关闭', exact: true}).click();await accountPage.getByRole('button', {name: '打开账号菜单', exact: true}).click();await accountPage.getByRole('menuitem', {name: '退出登录', exact: true}).click();await accountPage.waitForURL('**/login');await accountPage.getByRole('heading', {name: '欢迎回来', exact: true}).waitFor();assert.equal(await accountPage.evaluate(() => window.__serviceMock.loggedIn), false);await assertNoCredentialLeak(accountPage);
  });
  await check('logout cancels an inflight sign-in and blocks new authentication until it finishes', async () => {
    const result = await accountPage.evaluate(async password => {
      const state = window.__serviceMock, before = state.requests.filter(value => value.path === '/api/auth/sign-in/username').length, settled = state.authSettled;
      state.authDelayMs = 180;
      const old = fetch('/api/auth/sign-in/username', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({username: '3116776691', password, rememberMe: false})}).then(response => String(response.status), error => error.name);
      const deadline = Date.now() + 2000;
      while (state.requests.filter(value => value.path === '/api/auth/sign-in/username').length === before && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 0));
      const logout = fetch('/api/auth/sign-out', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
      const during = fetch('/api/auth/sign-in/username', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'}).then(response => String(response.status), error => error.name);
      const logoutStatus = (await logout).status, oldResult = await old, duringResult = await during;
      while (state.authSettled === settled && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
      state.authDelayMs = 80;
      return {logoutStatus, oldResult, duringResult, signInPosts: state.requests.filter(value => value.path === '/api/auth/sign-in/username').length - before, loggedIn: state.loggedIn};
    }, syntheticPassword);
    assert.deepEqual(result, {logoutStatus: 200, oldResult: 'AbortError', duringResult: 'AbortError', signInPosts: 1, loggedIn: false});
    await accountPage.getByRole('heading', {name: '欢迎回来', exact: true}).waitFor();await assertNoCredentialLeak(accountPage);
  });
  await check('logout pre-cancels a sign-in queued on body decoding before any native request', async () => {
    const result = await accountPage.evaluate(async password => {
      const state = window.__serviceMock, before = state.requests.filter(value => value.path === '/api/auth/sign-in/username').length, cancelBefore = state.cancels.length;
      let source;
      const body = new ReadableStream({start(controller) {source = controller;}});
      const request = new Request(new URL('/api/auth/sign-in/username', location.href), {method: 'POST', headers: {'Content-Type': 'application/json'}, body, duplex: 'half'});
      const queued = fetch(request).then(response => String(response.status), error => error.name);
      await Promise.resolve();
      const logoutStatus = (await fetch('/api/auth/sign-out', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'})).status;
      source.enqueue(new TextEncoder().encode(JSON.stringify({username: '3116776691', password, rememberMe: false})));source.close();
      const queuedResult = await queued;
      const newCancels = state.cancels.slice(cancelBefore);
      return {logoutStatus, queuedResult, signInPosts: state.requests.filter(value => value.path === '/api/auth/sign-in/username').length - before, preCancelledUnsentId: newCancels.some(id => !state.requests.some(request => request.requestId === id)), loggedIn: state.loggedIn};
    }, syntheticPassword);
    assert.deepEqual(result, {logoutStatus: 200, queuedResult: 'AbortError', signInPosts: 0, preCancelledUnsentId: true, loggedIn: false});
    await accountPage.getByRole('heading', {name: '欢迎回来', exact: true}).waitFor();await assertNoCredentialLeak(accountPage);
  });
  assert.equal(await accountPage.evaluate(() => window.__serviceMock.commands.some(value => ['native_status','initialize_admin','login_admin','logout_admin'].includes(value))), false);
  await configured.close();

  const streamed = await context();await mockService(streamed);const streamPage = await streamed.newPage();await streamPage.goto(origin);await enterEnglish(streamPage);await streamPage.waitForFunction(() => window.__serviceMock.requests.some(value => value.path === '/api/account'));
  await check('AI connection metadata is forwarded from the existing service unchanged', async () => {
    const response = await streamPage.evaluate(async () => {const response = await fetch('/api/analysis/provider');return {status: response.status, body: await response.json()};});
    assert.equal(response.status, 200);assert.deepEqual(response.body, {connection: {source: 'platform', configured: true, model: 'synthetic-model', hasKey: false, revision: 'synthetic-revision-v1', platformConfigured: true}});
  });
  await check('AI profile settings preserve exact approved methods and deletion scope', async () => {
    const result = await streamPage.evaluate(async () => {
      const before = window.__serviceMock.requests.length;
      const accepted = [];
      for (const method of ['PATCH', 'PUT', 'POST', 'DELETE']) {
        const response = await fetch('/api/analysis/provider', {method, ...(method === 'DELETE' ? {} : {body: JSON.stringify({source: 'platform'})})});
        accepted.push(response.status);
      }
      accepted.push((await fetch('/api/analysis/provider?scope=all', {method: 'DELETE'})).status);
      const forwarded = window.__serviceMock.requests.slice(before).map(({method,path}) => ({method,path}));
      const denied = [];
      for (const [path,method] of [['/api/analysis/provider?scope=all','GET'],['/api/analysis/provider?scope=all&other=1','DELETE'],['/api/analysis/provider?scope=one','DELETE'],['/api/analysis/provider#fragment','PUT'],['/api/admin/accounts?scope=all','GET']]) {
        const response = await fetch(path,{method});denied.push({status:response.status,code:(await response.json()).code});
      }
      return {accepted,forwarded,denied};
    });
    assert.deepEqual(result.accepted,[200,200,200,200,200]);
    assert.deepEqual(result.forwarded,[...['PATCH','PUT','POST','DELETE'].map(method=>({method,path:'/api/analysis/provider'})),{method:'DELETE',path:'/api/analysis/provider?scope=all'}]);
    assert.ok(result.denied.every(value=>value.status===503&&value.code==='native_service_unsupported'));
  });
  await check('App update entry identifies the actual runtime and fails closed without release configuration', async () => {
    await openSettings(streamPage);
    await streamPage.getByRole('button',{name:'查看版本与更新',exact:true}).click();
    await streamPage.getByText('发布源与验签公钥尚未配置',{exact:true}).waitFor();
    assert.equal(await streamPage.getByRole('button',{name:'检查更新',exact:true}).isDisabled(),true);
    assert.equal(await streamPage.getByText('windows-x86_64',{exact:true}).count(),1);
    assert.equal(await streamPage.evaluate(()=>window.__serviceMock.commands.filter(command=>command==='native_update_check'||command==='native_update_open_release').length),0);
    await streamPage.getByRole('button',{name:'关闭',exact:true}).click();
  });
  await check('stream headers and progressive bytes preserve split UTF-8 with consumer backpressure', async () => {
    const result = await streamPage.evaluate(async () => {
      const state = window.__serviceMock, text = '{"delta":"你好🌿"}\n{"result":{"primary":"完成"}}\n', bytes = Array.from(new TextEncoder().encode(text)), points = [0, 11, 12, 17, 19, bytes.length];
      const chunks = points.slice(0, -1).map((point, index) => bytes.slice(point, points[index + 1]));
      state.streamPlans.push({chunks, readDelayMs: 10});
      const response = await fetch('/api/assist/v2', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{"task":"synthetic","stream":true}'}), id = state.streamOpened.at(-1);
      await new Promise(resolve => setTimeout(resolve, 20));const readsBeforeConsumer = state.streamReads.filter(value => value === id).length;
      const reader = response.body.getReader(), decoder = new TextDecoder();const first = await reader.read();let value = decoder.decode(first.value, {stream: true});
      const firstBeforeComplete = !state.streamCompleted.includes(id);
      await new Promise(resolve => setTimeout(resolve, 20));const readsAfterFirstOnly = state.streamReads.filter(value => value === id).length;
      for (;;) {const next = await reader.read();if (next.done) break;value += decoder.decode(next.value, {stream: true});}value += decoder.decode();
      return {status: response.status, type: response.headers.get('content-type'), readsBeforeConsumer, readsAfterFirstOnly, firstBeforeComplete, value, expected: text, maxConcurrent: state.maxActiveReads, completed: state.streamCompleted.includes(id)};
    });
    assert.equal(result.status, 200);assert.equal(result.type, 'application/x-ndjson; charset=utf-8');assert.equal(result.readsBeforeConsumer, 0);assert.equal(result.readsAfterFirstOnly, 1);assert.equal(result.firstBeforeComplete, true);assert.equal(result.value, result.expected);assert.equal(result.maxConcurrent, 1);assert.equal(result.completed, true);
  });
  await check('401 and insufficient-balance 402 bodies keep their status with no paid retry', async () => {
    const result = await streamPage.evaluate(async () => {
      const state = window.__serviceMock, opened = state.streamOpened.length, requests = state.requests.length, results = [];
      for (const status of [401, 402]) {const text = JSON.stringify({error: status === 402 ? '余额不足，无法发起新的 AI 请求。' : '请先登录。', code: status === 402 ? 'insufficient_balance' : 'unauthorized'});state.streamPlans.push({status, contentType: 'application/json', chunks: [Array.from(new TextEncoder().encode(text))]});const response = await fetch('/api/assist/v2', {method: 'POST', body: '{"task":"synthetic","stream":true}'});results.push({status: response.status, data: await response.json()});}
      return {results, paidOpens: state.streamOpened.length - opened, requestDelta: state.requests.length - requests};
    });
    assert.deepEqual(result.results.map(value => value.status), [401, 402]);assert.equal(result.results[1].data.code, 'insufficient_balance');assert.equal(result.paidOpens, 2);assert.equal(result.requestDelta, 2);
  });
  await check('original NDJSON error payload passes through without a successful-result substitute', async () => {
    const result = await streamPage.evaluate(async () => {const text = '{"progress":{"completed":1}}\n{"error":"供应商用量待核实","code":"usage_pending"}\n';window.__serviceMock.streamPlans.push({chunks: [Array.from(new TextEncoder().encode(text))]});const response = await fetch('/api/assist/v2', {method: 'POST', body: '{"task":"synthetic","stream":true}'});return {status: response.status, text: await response.text(), expected: text};});assert.equal(result.status, 200);assert.equal(result.text, result.expected);
  });
  await check('stream AbortSignal and dropping an unread body both cancel the native body', async () => {
    const result = await streamPage.evaluate(async () => {
      const state = window.__serviceMock, bytes = Array.from(new TextEncoder().encode('{"delta":"first"}\n'));state.streamPlans.push({chunks: [bytes, bytes], readDelayMs: 100});
      const controller = new AbortController(), response = await fetch('/api/assist/v2', {method: 'POST', body: '{"stream":true}', signal: controller.signal}), abortedId = state.streamOpened.at(-1), reader = response.body.getReader(), pending = reader.read().then(() => 'unexpected-success', error => error.name);const deadline = Date.now() + 2000;while (!state.streamReads.includes(abortedId) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 0));const readStartedBeforeAbort = state.streamReads.includes(abortedId);controller.abort();const abortedResult = await pending;
      state.streamPlans.push({chunks: [bytes]});const dropped = await fetch('/api/assist/v2', {method: 'POST', body: '{"stream":true}'}), droppedId = state.streamOpened.at(-1);await dropped.body.cancel();
      return {abortedResult, readStartedBeforeAbort, abortedNative: state.cancels.includes(abortedId), droppedNative: state.cancels.includes(droppedId), droppedReads: state.streamReads.filter(value => value === droppedId).length, droppedReleased: !state.streams[droppedId]};
    });assert.deepEqual(result, {abortedResult: 'AbortError', readStartedBeforeAbort: true, abortedNative: true, droppedNative: true, droppedReads: 0, droppedReleased: true});
  });
  await check('native read errors fail the stream and cancel it without retrying the paid open', async () => {
    const result = await streamPage.evaluate(async () => {const state = window.__serviceMock, before = state.streamOpened.length;state.streamPlans.push({chunks: [Array.from(new TextEncoder().encode('first'))], errorAfterReads: 1});const response = await fetch('/api/assist/v2', {method: 'POST', body: '{}'}), id = state.streamOpened.at(-1), reader = response.body.getReader();await reader.read();let message;try {await reader.read();message = 'unexpected-success';} catch (error) {message = error.message;}return {message, cancelled: state.cancels.includes(id), opens: state.streamOpened.length - before};});assert.equal(result.message, '合成流读取失败');assert.equal(result.cancelled, true);assert.equal(result.opens, 1);
  });
  await check('logout retains and cancels an active response across the whole stream lifetime', async () => {
    const result = await streamPage.evaluate(async () => {const state = window.__serviceMock, bytes = Array.from(new TextEncoder().encode('chunk'));state.streamPlans.push({chunks: [bytes, bytes]});const response = await fetch('/api/assist/v2', {method: 'POST', body: '{}'}), id = state.streamOpened.at(-1), reader = response.body.getReader();await reader.read();const logoutStatus = (await fetch('/api/auth/sign-out', {method: 'POST', body: '{}'})).status;let readResult;try {await reader.read();readResult = 'unexpected-success';} catch (error) {readResult = error.name;}return {logoutStatus, readResult, cancelled: state.cancels.includes(id), reads: state.streamReads.filter(value => value === id).length, released: !state.streams[id]};});assert.deepEqual(result, {logoutStatus: 200, readResult: 'AbortError', cancelled: true, reads: 1, released: true});
  });
  await check('logout cancels a native stream read that is already pending', async () => {
    const result = await streamPage.evaluate(async () => {const state = window.__serviceMock, bytes = Array.from(new TextEncoder().encode('chunk'));state.streamPlans.push({chunks: [bytes, bytes], readDelayMs: 100});const response = await fetch('/api/assist/v2', {method: 'POST', body: '{}'}), id = state.streamOpened.at(-1), reader = response.body.getReader();await reader.read();const pending = reader.read().then(() => 'unexpected-success', error => error.name), deadline = Date.now() + 2000;while (state.streamReads.filter(value => value === id).length < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 0));const pendingReadStarted = state.streamReads.filter(value => value === id).length === 2, logoutStatus = (await fetch('/api/auth/sign-out', {method: 'POST', body: '{}'})).status;return {logoutStatus, pendingReadStarted, readResult: await pending, cancelled: state.cancels.includes(id), released: !state.streams[id]};});assert.deepEqual(result, {logoutStatus: 200, pendingReadStarted: true, readResult: 'AbortError', cancelled: true, released: true});
  });
  await check('logout cancels a pending stream open before any chunk can be read', async () => {
    const result = await streamPage.evaluate(async () => {const state = window.__serviceMock, before = state.streamOpened.length;state.streamPlans.push({chunks: [[1]], openDelayMs: 100});const opening = fetch('/api/assist/v2', {method: 'POST', body: '{}'}).then(() => 'unexpected-success', error => error.name);const deadline = Date.now() + 2000;while (state.streamOpened.length === before && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 0));const id = state.streamOpened.at(-1), logoutStatus = (await fetch('/api/auth/sign-out', {method: 'POST', body: '{}'})).status, openResult = await opening;return {logoutStatus, openResult, cancelled: state.cancels.includes(id), reads: state.streamReads.filter(value => value === id).length};});assert.deepEqual(result, {logoutStatus: 200, openResult: 'AbortError', cancelled: true, reads: 0});
  });
  await check('logout pre-cancels a stream request still waiting for its original JSON body', async () => {
    const result = await streamPage.evaluate(async () => {const state = window.__serviceMock, before = state.streamOpened.length;let source;const body = new ReadableStream({start(controller) {source = controller;}}), request = new Request(new URL('/api/assist/v2', location.href), {method: 'POST', body, duplex: 'half'}), queued = fetch(request).then(() => 'unexpected-success', error => error.name);await Promise.resolve();const logoutStatus = (await fetch('/api/auth/sign-out', {method: 'POST', body: '{}'})).status;source.enqueue(new TextEncoder().encode('{"stream":true}'));source.close();return {logoutStatus, queuedResult: await queued, opens: state.streamOpened.length - before};});assert.deepEqual(result, {logoutStatus: 200, queuedResult: 'AbortError', opens: 0});
  });
  await streamed.close();

  const mobile = await context({viewport: {width: 360, height: 800}, isMobile: true, hasTouch: true}), mobilePage = await mobile.newPage();await mobilePage.goto(origin);
  await check('original bookshelf and reused login fit a 360px mobile viewport', async () => {
    await enterEnglish(mobilePage);let sizes = await mobilePage.evaluate(() => ({width: innerWidth, document: document.documentElement.scrollWidth}));assert.ok(sizes.document <= sizes.width + 1, JSON.stringify(sizes));await mobilePage.screenshot({path: path.join(out, 'guest-home-mobile-360.png'), fullPage: true});
    await mobilePage.getByRole('link', {name: '登录 AI 服务', exact: true}).click();await mobilePage.getByRole('heading', {name: '欢迎回来', exact: true}).waitFor();sizes = await mobilePage.evaluate(() => ({width: innerWidth, document: document.documentElement.scrollWidth}));assert.ok(sizes.document <= sizes.width + 1, JSON.stringify(sizes));await mobilePage.screenshot({path: path.join(out, 'unconfigured-original-login-mobile-360.png'), fullPage: true});
  });
  await mobile.close();assert.equal(apiNetworkAttempts, 0);
} catch (error) {
  errors.push(error instanceof Error ? error.message : String(error));process.exitCode = 1;
  for (const [index, page] of (browser?.contexts() || []).flatMap(value => value.pages()).entries()) await page.screenshot({path: path.join(out, `failure-${index}.png`), fullPage: true}).catch(() => {});
} finally {
  await browser?.close();const report = {status: errors.length ? 'FAIL' : 'PASS', scope: 'Browser UI with original account/wallet components and synthetic account-service IPC; not native/remote/payment integration', checks, apiNetworkAttempts, errors};fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');console.log(JSON.stringify({status: report.status, passedChecks: checks.length, apiNetworkAttempts, report: path.join(out, 'report.json'), errors}));
}
