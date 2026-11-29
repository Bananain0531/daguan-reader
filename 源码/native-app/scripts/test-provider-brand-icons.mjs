// Isolated rendering fixture: no live account, library or AI requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..');
const source=path.resolve(app,'../components/model-mark.tsx').replaceAll('\\','/');
const out=path.resolve(app,'../../.impeccable/review/provider-brand-icons-20261127');
fs.mkdirSync(out,{recursive:true});
const fixture={name:'provider-icon-fixture',enforce:'pre',
  configureServer(server){server.middlewares.use((req,res,next)=>{
    if(req.url!=='/__brand-icons')return next();
    res.setHeader('Content-Type','text/html');
    res.end('<!doctype html><html><body><main id="root"></main><script type="module" src="/__brand-icons.js"></script></body></html>');
  });},
  resolveId(id){if(id==='/__brand-icons.js')return '\0brand-icons';},
  load(id){if(id!=='\0brand-icons')return;return `import React from 'react';import{createRoot}from'react-dom/client';import{ModelMark}from'/@fs/${source}';
    const entries=[['ChatGPT','codex'],['Kimi','kimi'],['DeepSeek','deepseek'],['豆包','openai',{id:'doubao',kind:'openai',name:'豆包',model:'doubao-test'}],['Custom API','openai',{id:'custom',kind:'openai',name:'Custom',model:'custom-model'}]];
    function App(){return React.createElement(React.Fragment,null,...['light','dark'].map(theme=>React.createElement('section',{key:theme,'data-theme':theme,style:{background:theme==='dark'?'#1f3028':'#fff',color:theme==='dark'?'#e5efe8':'#2c4038',padding:'24px',display:'grid',gap:'22px',width:'290px'}},...entries.map(([name,kind,connection])=>React.createElement('div',{key:name,style:{display:'flex',alignItems:'center',gap:'24px'}},React.createElement('span',{style:{width:'88px',fontSize:'14px'}},name),...[16,24,32].map(size=>React.createElement(ModelMark,{key:size,kind,connection,size})))))));}
    document.body.style.cssText='margin:0;display:grid;font-family:Segoe UI,Microsoft YaHei,sans-serif';document.getElementById('root').style.cssText='display:flex';createRoot(document.getElementById('root')).render(React.createElement(App));`;},
};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),plugins:[fixture],cacheDir:path.join(app,'test-results','vite-brand-icons-'+process.pid),server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL('C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:676,height:320}});
  const errors=[],external=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await page.goto(origin+'/__brand-icons');await page.locator('[data-provider="doubao"]').first().waitFor();
  for(const brand of ['openai','kimi','deepseek','doubao','api'])assert.equal(await page.locator('[data-provider="'+brand+'"]').count(),6);
  assert.equal(await page.locator('.lucide-brain-circuit').count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.screenshot({path:path.join(out,'brand-marks-light-dark.png')});
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',marks:['openai','kimi','deepseek','doubao','api'],sizes:[16,24,32],errors,external},null,2));
}finally{await browser?.close();await server.close();}
