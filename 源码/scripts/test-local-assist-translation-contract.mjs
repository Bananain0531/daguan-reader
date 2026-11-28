import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const entry = `
  export {dispatchAssist} from './lib/local-assist/dispatch';
  export {readerJSON} from './lib/reader-json';
  export {researchTranslationHash, researchTranslationBlockId} from './lib/research-translation-types';
`;
const {outputFiles} = await build({
  stdin: {contents: entry, resolveDir: fileURLToPath(new URL('../',import.meta.url))},
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
});
const {dispatchAssist,readerJSON,researchTranslationHash,researchTranslationBlockId} =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));

const owner = 'translation-contract-test';
const privateText = 'synthetic private provider diagnostic';
let reply;
let requests = 0;
const config = {
  model: 'deepseek-flash', revision: 'synthetic',
  request: async () => { requests++; return reply(); },
};
const {cacheKey,providerRevision} = await readerJSON(
  await dispatchAssist({task:'research-identity',kind:'translation'},owner,config), 'fixture identity');
assert.equal(requests,0);
const blocks = await Promise.all(['The first result improved.','The second result did not change.'].map(async(text,index)=>{
  const sourceHash = await researchTranslationHash(text);
  return {id:researchTranslationBlockId(1,index,sourceHash),page:1,index,text,sourceHash};
}));
const payload = {task:'research-translation',translationCacheKey:cacheKey,input:{
  documentId:'pdf-'+'3'.repeat(64),title:'合成文献',targetLanguage:'zh-CN',providerRevision,blocks,
}};
const translated = {id:blocks[0].id,translation:'第一项结果有所改善。'};
const success = entries => Response.json({choices:[{
  finish_reason:'stop',message:{content:JSON.stringify({translations:entries})},
}]});
async function send(body=payload) {
  const response = await dispatchAssist(body,owner,config);
  assert.match(response.headers.get('Cache-Control'),/no-store/);
  assert.ok(!(await response.clone().text()).includes(privateText));
  return readerJSON(response,'fixture translation');
}
reply = () => success([translated]);
const partial = await send();
assert.deepEqual(partial.translations,[translated]);
assert.deepEqual(partial.missingBlockIds,[blocks[1].id]);
const beforeStale = requests;
await assert.rejects(send({...payload,translationCacheKey:'outdated'}),{status:409});
assert.equal(requests,beforeStale);

reply = () => success([translated,translated]);
await assert.rejects(send(),{status:502,code:'research_translation_incomplete'});
for(const providerStatus of [401,402,403,429,500,504]) {
  reply=()=>new Response(privateText,{status:providerStatus,headers:{'Retry-After':'7'}});
  const before=requests;
  await assert.rejects(send(),error=>{
    assert.equal(error.status,providerStatus===429?429:502);
    assert.equal(error.providerStatus,[401,402,403,429].includes(providerStatus)?providerStatus:undefined);
    assert.equal(error.retryAfterMs,providerStatus===429?7000:undefined);
    return true;
  });
  assert.equal(requests,before+1);
}
console.log('PASS Native research translation dispatcher and reader preserve partial results, reject stale configuration, and communicate provider failures without exposing private content or retrying.');
