// Local development preview only. Serves the production App with an isolated sample library.
import {createServer} from 'vite';
import path from 'node:path';
import fs from 'node:fs';
import {researchPreviewSample} from './preview/research-sample.mjs';
import {previewAgentBridge} from './preview-agent-bridge.mjs';

const app=path.resolve(import.meta.dirname,'..');
const port=Number(process.env.TRANSIGHT_PREVIEW_PORT||1430);
const sample=researchPreviewSample();
const mobile=process.env.TRANSIGHT_PREVIEW_MOBILE==='1';
const fixture=mobile?fs.readFileSync(path.join(app,'../scripts/fixtures/transight-open-v1.zip')):undefined;
const chatgpt=process.env.TRANSIGHT_PREVIEW_CHATGPT==='1';
const agentExecutable=path.resolve(app,'../../.build-cache/local-index-20261128/output-backpressure/reader-preview-agent.exe');
if(chatgpt&&!fs.existsSync(agentExecutable))throw new Error('ChatGPT 本地连接程序尚未构建。');
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port,strictPort:true},plugins:[...(chatgpt?[previewAgentBridge({executable:agentExecutable})]:[]),{
  name:'local-research-preview',
  transformIndexHtml(html){return html.replace(/src="\/src\/main\.tsx(?:\?[^\"]*)?"/,'src="/scripts/preview/research-preview.ts"');},
  configureServer(instance){instance.middlewares.use((req,res,next)=>{
    // AI remains same-origin through the explicit local bridge; the browser
    // never receives provider credentials or contacts a model endpoint directly.
    res.setHeader('Content-Security-Policy',"connect-src 'self' ws://127.0.0.1:"+port+" blob:; object-src 'none'");
    if(req.url?.split('?')[0]==='/__preview/document.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(sample));return;}
    if(mobile&&req.url==='/__preview/library.zip'){res.setHeader('Content-Type','application/zip');res.end(fixture);return;}
    if(mobile&&req.url?.split('?')[0]==='/design-preview'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(app,'scripts/preview/design-preview.html')));return;}
    const reviewImage=req.url?.split('?')[0]?.match(/^\/__design\/(before-desktop|before-mobile|desktop|mobile|zip-desktop|zip-mobile)\.png$/);
    if(mobile&&reviewImage){const file=path.join(app,'../../.impeccable/review',reviewImage[1]+'.png');if(fs.existsSync(file)){res.setHeader('Content-Type','image/png');res.setHeader('Cache-Control','no-store');res.end(fs.readFileSync(file));return;}}
    const lightImage=req.url?.split('?')[0]?.match(/^\/__design(3|4)\/([a-z0-9-]+)\.png$/);
    if(mobile&&lightImage){const file=path.join(app,'../../.impeccable/review-v'+lightImage[1],lightImage[2]+'.png');if(fs.existsSync(file)){res.setHeader('Content-Type','image/png');res.setHeader('Cache-Control','no-store');res.end(fs.readFileSync(file));return;}}
    if(mobile&&req.url==='/phone-preview'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(app,'scripts/preview/phone-preview.html')));return;}
    next();
  });},
}]});
await server.listen();
console.log(`Transight research preview: http://127.0.0.1:${port}/`);
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await server.close();process.exit(0);});
