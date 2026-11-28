import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app = path.resolve(import.meta.dirname, '..');
const base = '/@fs/' + path.dirname(app).replaceAll('\\', '/');
const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE ||
  'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
const server = await createServer({root: app, configFile: path.join(app, 'vite.config.ts'),
  server: {host: '127.0.0.1', port: 0, hmr: false}});
let browser, page;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const context = await browser.newContext({hasTouch: true, viewport: {width: 1440, height: 900}});
  const errors = [];
  let nativeFixture = true;
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (/^https?:$/.test(url.protocol) && url.origin !== origin) {
      errors.push('External request to ' + url.origin);
      return route.abort();
    }
    if (nativeFixture && url.pathname.endsWith('/src/provider-ipc.ts')) {
      return route.fulfill({contentType: 'application/javascript', body: `
        export const supportsProviderKeyStorage = () => true;
        export const providerKeyStatus = async () => !window.__testKeyMissing;
        export async function providerKeySave(key) {
          if (key !== 'synthetic-ui-key') throw Error('Unexpected test key');
          window.__testKeyMissing = false;
        }
        export async function providerKeyRemove() { window.__testKeyMissing = true; }
        export async function providerBalance() {
          if (window.__testKeyMissing) throw 'missing-key';
          window.__balanceQueries = (window.__balanceQueries || 0) + 1;
          const failure = window.__balanceFailure;
          const result = {isAvailable: window.__balanceAvailable !== false, balanceInfos: window.__testBalances || [
            {currency: 'CNY', totalBalance: '29.55', grantedBalance: '0.00', toppedUpBalance: '29.55'}
          ]};
          if (window.__holdBalance) {
            window.__holdBalance = false;
            await new Promise(resolve => { window.__releaseBalance = resolve; });
          }
          if (failure) throw failure;
          return result;
        }
        export async function startProviderRequest(id, body, emit) {
          if (window.__testKeyMissing || body.prompt !== JSON.stringify({test:'connection'}) || body.images.length) {
            window.__unexpectedProviderCall = true; throw Error('Unexpected provider IPC');
          }
          window.__connectionTests = (window.__connectionTests || 0) + 1;
          emit({type:'started'});
          emit({type:'headers',status:200,contentType:'application/json',retryAfter:null,requestId:id});
          const response={model:body.model,choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}],usage:{prompt_tokens:7,completion_tokens:3}};
          emit({type:'chunk',bytes:[...new TextEncoder().encode(JSON.stringify(response))]});
          emit({type:'finished',error:null});
        }
        export async function cancelProviderRequest() { throw Error('Unexpected cancellation'); }
      `});
    }
    return route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', {name, exact: true});
  const tab = name => page.getByRole('tab', {name, exact: true});
  const aiDialog = page.getByRole('dialog', {name: '配置 AI 接口', exact: true});
  const balance = page.getByRole('group', {name: 'DeepSeek 账户余额', exact: true});
  const refreshBalance = balance.getByRole('button', {name: '刷新账户余额', exact: true});
  const close = async () => {
    await button('关闭 AI 接口配置').click();
    await aiDialog.waitFor({state: 'hidden'});
  };
  async function checkAISettings(expectedThinking) {
    await button('阅读设置').click();
    const readingDialog = page.getByRole('dialog', {name: '阅读设置', exact: true});
    await tab('阅读').waitFor();
    await tab('外观').waitFor();
    assert.equal(await readingDialog.getByRole('tab').count(), 2);
    assert.equal(await readingDialog.getByText('DeepSeek API Key').count(), 0);
    await button('关闭阅读设置').click();
    await readingDialog.waitFor({state: 'hidden'});
    await button('配置 AI 接口').click();
    await aiDialog.waitFor();
    await button('移除 Key').waitFor();
    const keyInput = aiDialog.getByLabel('DeepSeek API Key', {exact: true});
    assert.equal(await keyInput.inputValue(), '');
    assert.match(await keyInput.getAttribute('placeholder'), /已保存/);
    assert.equal(await aiDialog.getByRole('radio').count(), 0);
    assert.equal(await aiDialog.getByText(/V4 Pro/).count(), 0);
    await aiDialog.getByText(/DeepSeek Flash/).waitFor();
    assert.equal(await aiDialog.getByRole('checkbox', {name:'启用思考模式'}).isChecked(), expectedThinking);
    for (const removed of ['本地费用估算设置', 'AI 用量与费用估算', '单次最大输出 token']) {
      assert.equal(await aiDialog.getByText(removed, {exact: true}).count(), 0);
    }
  }

  async function exerciseKeyLifecycle(layout) {
    const input=aiDialog.getByLabel('DeepSeek API Key',{exact:true});
    const verify=button('验证连接');
    const before=await page.evaluate(()=>window.__connectionTests||0);
    await button('移除 Key').click();
    await aiDialog.getByText('已移除本机 API Key。',{exact:true}).waitFor();
    assert.ok(await verify.isDisabled());
    await input.fill('synthetic-ui-key');
    assert.ok(await verify.isDisabled());
    await button('保存设置').click();
    await aiDialog.getByText('AI 接口设置已保存。',{exact:true}).waitFor();
    assert.equal(await input.inputValue(),'');
    assert.match(await input.getAttribute('placeholder'),/已保存/);
    await verify.click();
    await aiDialog.getByText('DeepSeek 连接验证成功。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__connectionTests),before+1);
    const persisted=await page.evaluate(async base=>{
      const {activeLocalWorkspace,localList}=await import(base+'/lib/local-data/database.ts');
      const rows=await localList(activeLocalWorkspace(),'');
      return JSON.stringify([rows,localStorage,sessionStorage]).includes('synthetic-ui-key');
    },base);
    assert.equal(persisted,false);
    console.log('PASS Shared key removal, save and connection validation — '+layout);
  }

  async function checkBalanceLifecycle() {
    await balance.getByText('¥29.55', {exact: true}).waitFor();
    await page.evaluate(() => {
      window.__testBalances = [
        {currency: 'CNY', totalBalance: '0.00', grantedBalance: '0.00', toppedUpBalance: '0.00'},
        {currency: 'USD', totalBalance: '0.0036', grantedBalance: '0.0036', toppedUpBalance: '0.00'}
      ];
    });
    await refreshBalance.click();
    await balance.getByText(/US\$\s*0\.0036/).last().waitFor();
    assert.match(await balance.innerText(), /¥\s*0\.00/);
    await page.evaluate(() => {window.__balanceFailure = 'timeout';});
    await refreshBalance.click();
    await balance.getByText(/上次余额/).waitFor();
    assert.match(await balance.innerText(), /0\.0036/);
    await page.evaluate(() => {window.__balanceFailure = '';});

    // Hold the previous account's response while a key is removed and replaced.
    await page.evaluate(() => {window.__holdBalance = true;});
    await refreshBalance.click();
    await page.waitForFunction(() => typeof window.__releaseBalance === 'function');
    await button('移除 Key').click();
    await aiDialog.getByText('已移除本机 API Key。', {exact:true}).waitFor();
    assert.doesNotMatch(await balance.innerText(), /0\.0036/);
    await page.evaluate(() => {
      window.__testBalances = [{currency: 'CNY', totalBalance: '6.97', grantedBalance: '0.00', toppedUpBalance: '6.97'}];
    });
    await aiDialog.getByLabel('DeepSeek API Key', {exact: true}).fill('synthetic-ui-key');
    await button('保存设置').click();
    await balance.getByText('¥6.97', {exact:true}).waitFor();
    await page.evaluate(async () => {
      window.__releaseBalance();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.match(await balance.innerText(), /6\.97/);
    assert.doesNotMatch(await balance.innerText(), /0\.0036/);

    await page.evaluate(() => {window.__balanceFailure = 'invalid-key';});
    await refreshBalance.click();
    await page.waitForFunction(() => !document.querySelector('[aria-label="DeepSeek 账户余额"]')?.textContent.includes('6.97'));
    await page.evaluate(() => {window.__balanceFailure = ''; window.__testBalances = null;});
    await refreshBalance.click();
    await balance.getByText('¥29.55', {exact: true}).waitFor();
    console.log('PASS Manual refresh, multiple currencies, sub-cent precision, stale request after key replacement and error recovery.');
  }

  async function checkShelfBalances() {
    for (const width of [390, 1440]) {
      await page.setViewportSize({width, height: 844});
      for (const route of ['/', '/chinese', '/research']) {
        await page.goto(origin + route);
        await button('AI 深度预处理').click();
        const sheet = page.getByRole('dialog', {name: 'AI 深度预处理', exact:true});
        await sheet.getByRole('group', {name:'DeepSeek 账户余额'}).getByText('¥29.55', {exact:true}).waitFor();
        await refreshBalance.click({trial: true});
        const bounds = await balance.boundingBox();
        const refresh = await refreshBalance.boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, 'Balance fits within viewport');
        assert.ok(refresh && refresh.x >= bounds.x && refresh.x + refresh.width <= bounds.x + bounds.width + 1,
          'Refresh fits inside balance row');
        assert.equal(await page.evaluate(() => window.__balanceQueries), 1);
        if (route === '/research') {
          await page.evaluate(() => {
            window.__testBalances = [{currency: 'CNY', totalBalance: '0', grantedBalance: '0', toppedUpBalance: '0'}];
            window.__balanceAvailable = false;
            window.dispatchEvent(new Event('transight-ai-preparation-settled'));
          });
          await balance.getByText('¥0.00', {exact:true}).waitFor();
          await balance.getByText('当前余额不足', {exact:true}).waitFor();
          assert.equal(await page.evaluate(() => window.__balanceQueries), 2);
        }
      }
      console.log('PASS Real shelf preprocessing balance for English, Chinese and research at width ' + width);
    }
  }

  await page.goto(origin);
  await page.getByRole('heading', {name: '选择资料保存文件夹', exact: true}).waitFor();
  await page.evaluate(async base => {
    const {localSet} = await import(base + '/lib/local-data/database.ts');
    const {useBrowserLibrary} = await import(base + '/lib/local-data/disk-library.ts');
    const {saveLocalBook} = await import(base + '/lib/local-data/library.ts');
    const {saveLocalChineseBook} = await import(base + '/lib/local-data/chinese.ts');
    const {defaultAISettings, AI_SETTINGS_KEY} = await import(base + '/lib/local-assist/settings.ts');
    const {defaultAnalysisSettings} = await import(base + '/lib/analysis-types.ts');
    const owner = 'shared-ai-ui-' + crypto.randomUUID();
    const book = {id: 'settings-english', title: 'Settings fixture', author: 'QA', format: 'TXT',
      chapters: [{id: 'c1', title: 'One', paragraphs: ['A synthetic sentence.']}]};
    await saveLocalBook(owner, book);
    await saveLocalChineseBook(owner, {...book, id: 'settings-chinese', title: '设置样书'});
    await localSet(owner, AI_SETTINGS_KEY, {...defaultAISettings, model:'deepseek-v4-pro', maxTokens: 4321});
    await localSet(owner, 'assist:settings', {...defaultAnalysisSettings, detail: 'detailed', spoilerFree: true});
    await localSet(owner, 'assist:result:shared-ai-fixture', {result: 'preserved'});
    useBrowserLibrary(owner);
  }, base);
  await checkAISettings(false);
  await exerciseKeyLifecycle('desktop');
  await checkBalanceLifecycle();
  await aiDialog.getByRole('checkbox', {name:'启用思考模式'}).check();
  await button('保存设置').click();
  await page.getByText('AI 接口设置已保存。', {exact: true}).waitFor();
  await close();
  await button('阅读 Settings fixture').click();
  await button('打开阅读助手').click();
  await button('内容梳理').click();
  await button('生成全局总结').waitFor();
  assert.equal(await button('AI 输出设置').count(), 0);
  await button('返回书架').click();

  await page.getByRole('link', {name: '中文阅读', exact: true}).click();
  await checkAISettings(true);
  await close();
  await button('阅读 设置样书').click();
  await button('打开AI助手').click();
  await tab('内容梳理').click();
  await button('生成全书梳理').waitFor();
  assert.equal(await button('中文AI接口设置').count(), 0);
  await page.evaluate(() => {window.__testKeyMissing = true;});
  await button('生成全书梳理').click();
  await page.getByRole('alert').getByRole('button', {name: '配置 AI 接口'}).click({timeout: 10000});
  await aiDialog.getByPlaceholder('填写 DeepSeek API Key').waitFor();
  assert.equal(await aiDialog.getByRole('checkbox', {name:'启用思考模式'}).isChecked(), true);
  await close();
  await page.evaluate(() => {window.__testKeyMissing = false;});
  await button('返回中文书架').click();

  await page.getByRole('link', {name: '科研阅读', exact: true}).click();
  await checkAISettings(true);
  await close();
  await page.setViewportSize({width: 390, height: 844});
  await button('设置').click();
  await checkAISettings(true);
  await exerciseKeyLifecycle('phone');
  await close();
  const stored = await page.evaluate(async base => {
    const {activeLocalWorkspace, localGet} = await import(base + '/lib/local-data/database.ts');
    const owner = activeLocalWorkspace();
    const settings = await localGet(owner, 'assist:settings');
    return {model: (await localGet(owner, 'ai:settings')).model, detail: settings.detail, spoilers: settings.spoilerFree, cached: await localGet(owner, 'assist:result:shared-ai-fixture'),
      unexpectedProviderCall: !!window.__unexpectedProviderCall};
  }, base);
  assert.deepEqual(stored, {model:'deepseek-flash', detail: 'detailed', spoilers: true, cached: {result: 'preserved'}, unexpectedProviderCall: false});
  await checkShelfBalances();
  nativeFixture=false;
  for(const width of [390,1440]){
    await page.setViewportSize({width,height:844});
    await page.goto(origin);
    if(width===390)await button('设置').click();
    await button('配置 AI 接口').click();
    const input=aiDialog.getByLabel('DeepSeek API Key',{exact:true});
    await aiDialog.getByText(/当前为浏览器预览/).waitFor();
    assert.ok(await input.isDisabled());
    assert.ok(await button('验证连接').isDisabled());
    await balance.waitFor();
    assert.doesNotMatch(await balance.innerText(), /[¥$]\s*\d/);
    assert.equal(await aiDialog.getByText(/检查网络/).count(),0);
    const denied=await page.evaluate(async base=>{
      const {providerKeySave,providerKeyRemove,providerBalance}=await import(base+'/native-app/src/provider-ipc.ts');
      const results=await Promise.allSettled([providerKeySave('synthetic-ui-key'),providerKeyRemove(),providerBalance()]);
      return results.map(result=>result.reason);
    },base);
    assert.deepEqual(denied,['native-required','native-required','native-required']);
    await close();
  }
  console.log('PASS Plain desktop and mobile browser previews show installed-app instructions and decline credential operations before IPC.');
  assert.deepEqual(errors, []);
  console.log('PASS: top-level AI settings and credential shared across three modes; reading and appearance tabs only; limits and ledger absent; output preferences and cached answer preserved.');
} catch (error) {
  if (page) console.error(await page.locator('body').innerText());
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
