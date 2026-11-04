// Verifies the actual delivery candidate, with no account origin or user data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(appRoot,'test-results/native-unconfigured');fs.mkdirSync(out,{recursive:true});
const checks=[];const report=extra=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'RUNNING',scope:'Actual Windows delivery-candidate WebView2/Tauri with account origin intentionally unconfigured; separate temporary WebView profile',checks,...extra},null,2));
report({});
const done=name=>{checks.push({name,status:'PASS'});console.log('PASS '+name);report({});};
const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));
const exe=process.env.TRANSIGHT_NATIVE_TEST_EXE || path.join(appRoot,'src-tauri/target/debug/transight-native.exe');
const profile=fs.mkdtempSync(path.join(out,'webview-profile-'));
const child=spawn(exe,[],{cwd:path.dirname(exe),env:{...process.env,TRANSIGHT_NATIVE_TEST_RUNTIME_DIR:path.join(profile,'native-runtime'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,WEBVIEW2_USER_DATA_FOLDER:profile},windowsHide:true,stdio:'ignore'});
let browser;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try {
  let ready=false;for(let i=0;i<80;i++){if(child.exitCode!==null)throw new Error('Delivery candidate exited before WebView2 opened');try{if((await fetch(`http://127.0.0.1:${port}/json/version`)).ok){ready=true;break;}}catch{}await wait(250);}assert.ok(ready);
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
  browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);const context=browser.contexts()[0];let page;
  for(let i=0;i<60;i++){page=context.pages().find(p=>/tauri\.localhost|tauri:\/\/localhost/.test(p.url()));if(page)break;await wait(250);}assert.ok(page);
  await page.getByRole('heading',{name:'今天，从哪一本开始？'}).waitFor({timeout:30000});
  const status=await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('account_service_status'));assert.equal(status.configured,false);assert.equal(status.origin,null);
  done('delivery candidate has no fixture endpoint or default online service');
  const streamRefusal=await page.evaluate(async()=>{try{await window.__TAURI_INTERNALS__.invoke('account_service_stream_open',{path:'/api/assist/v2',method:'POST',body:'{}',requestId:crypto.randomUUID()});return null;}catch(error){return {code:error.code,status:error.status};}});assert.equal(streamRefusal.code,'service_not_configured');assert.equal(streamRefusal.status,503);
  done('native paid stream is present but fails closed before network when service is unconfigured');
  await page.getByRole('button',{name:'App 设置',exact:true}).click();
  await page.getByRole('button',{name:'查看版本与更新',exact:true}).click();
  await page.getByText('发布源与验签公钥尚未配置',{exact:true}).waitFor();
  const updates=await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('native_update_status'));
  assert.equal(updates.configured,false);assert.equal(updates.platform,'windows-x86_64');assert.equal(updates.installationSupported,false);
  assert.equal(await page.getByRole('button',{name:'检查更新',exact:true}).isDisabled(),true);
  const noCandidate=await page.evaluate(async()=>{try{await window.__TAURI_INTERNALS__.invoke('native_update_open_release',{checkToken:'SYNTHETIC-NO-VERIFIED-CANDIDATE',confirmed:true});return true;}catch{return false;}});assert.equal(noCandidate,false);
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  done('signed update commands exist but no source, key, candidate, download or installation is enabled');
  const filesBoundary=await page.evaluate(async()=>{
    const invoke=window.__TAURI_INTERNALS__.invoke;
    const capture=async(command,args)=>{try{await invoke(command,args);return {success:true};}catch(error){return {code:error?.code||null,message:typeof error==='string'?error:String(error?.message||error)};}};
    return {
      invalidName:await capture('native_files_save_begin',{suggestedName:'../outside.zip'}),
      unknownWriter:await capture('native_files_save_write',{id:'SYNTHETIC-NO-HANDLE',offset:0,bytes:[1]}),
      unknownReader:await capture('native_files_read_import',{id:'SYNTHETIC-NO-HANDLE',offset:0,length:1}),
      arbitraryFs:await capture('plugin:fs|read_file',{path:'C:/TRANSIGHT-SYNTHETIC-DOES-NOT-EXIST.zip',options:{}}),
      unsolicitedClose:await capture('native_close_finish',{requestId:999999,saved:true}),
    };
  });
  assert.equal(filesBoundary.invalidName.code,'invalid_name');assert.equal(filesBoundary.unknownWriter.code,'unknown_handle');assert.equal(filesBoundary.unknownReader.code,'unknown_handle');
  assert.match(filesBoundary.arbitraryFs.message,/not allowed|permission|denied/i);assert.ok(!filesBoundary.unsolicitedClose.success);
  done('real native backup commands require system selections and opaque handles, generic filesystem IPC and unsolicited close remain denied');
  const allowed=await page.evaluate(async()=>{try{await window.__TAURI_INTERNALS__.invoke('initialize_admin',{username:'3116776691',password:'SYNTHETIC-NOT-USED',confirmation:'SYNTHETIC-NOT-USED'});return true;}catch{return false;}});assert.equal(allowed,false);
  done('separate device administrator initialization is not exposed by the shipped App');
  await page.getByRole('button',{name:'登录账户',exact:true}).click();await page.locator('#account-password').waitFor();assert.equal(await page.locator('#account-password').isDisabled(),true);
  done('unconfigured account service disables real credential entry');
  await page.getByRole('button',{name:'返回本机书架',exact:true}).click();
  await page.getByRole('button',{name:/英语阅读.*打开书架/}).click();
  const browserStore=page.getByRole('button',{name:'使用浏览器资料库',exact:true});
  await Promise.race([browserStore.waitFor({timeout:15000}),page.getByRole('navigation',{name:'阅读模式'}).waitFor({timeout:15000})]);
  if(await browserStore.isVisible())await browserStore.click();
  await page.getByRole('navigation',{name:'阅读模式'}).waitFor({timeout:15000});
  await page.screenshot({path:path.join(out,'windows-native-reader.png'),fullPage:true});
  await context.setOffline(true);
  await page.getByRole('link',{name:'中文阅读',exact:true}).click();await page.waitForURL('**/chinese');await page.locator('.chinese-app').waitFor();
  await page.getByRole('link',{name:'科研阅读',exact:true}).click();await page.waitForURL('**/research');await page.locator('.research-app').waitFor();
  done('bundled original three-mode reading navigation works without the old website');
  report({status:'PASS',checks,executable:path.basename(exe),accountOrigin:null});console.log('PASS actual unconfigured Windows delivery candidate');
} catch(error) {report({status:'FAIL',error:error instanceof Error?error.message:String(error)});throw error;}
finally {if(browser)await browser.close().catch(()=>{});if(child.exitCode===null)child.kill();}
