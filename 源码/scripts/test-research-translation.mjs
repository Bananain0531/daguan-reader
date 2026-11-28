import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
const output=path.resolve('.sites-runtime/research-translation-tests');fs.mkdirSync(output,{recursive:true});
function compile(source,name){let code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;code=code.replace(/from (['"])([^'"]+)\1/g,(_m,_q,id)=>`from '${id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);fs.writeFileSync(path.join(output,name+'.mjs'),code);}
for(const name of ['research-translation-types','research-translation-blocks','research-translation-quality','research-translation-service','deepseek-client','analysis-api','local-content-policy'])compile('lib/'+name+'.ts',name);compile('app/api/research/translation/route.ts','route');
fs.writeFileSync(path.join(output,'analysis-material.mjs'),'export class AnalysisError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'library-store.mjs'),'export class LibraryError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'text-storage.mjs'),'export class TextStorageError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'library-api.mjs'),`import {LibraryError} from './library-store.mjs';export let owner='owner-a';export function setOwner(value){owner=value;}export async function libraryUser(){if(!owner)throw new LibraryError('登录失效',401);return owner;}export function libraryResponse(value,status=200){return Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});}`);
fs.writeFileSync(path.join(output,'ai-connection-config.mjs'),`export let config={provider:'custom',key:'fixture-private-key',model:'fixture-model',url:'https://fixture.invalid/v1/chat/completions',service:'generic',revision:'revision-a'};export function setConfig(value){config=value;}export const calls=[];export async function resolveAccountAIConfig(owner){calls.push(owner);if(config instanceof Error)throw config;return config;}`);
fs.writeFileSync(path.join(output,'ai-endpoint.mjs'),'export async function assertPublicAIEndpoint(value){return value;}');
fs.writeFileSync(path.join(output,'ai-usage.mjs'),'export const calls=[];export let failure=null;export function setFailure(value){failure=value;}export async function reserveAIRequest(owner){calls.push(owner);if(failure)throw failure;}');
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),types=await load('research-translation-types'),blocks=await load('research-translation-blocks'),service=await load('research-translation-service'),config=await load('ai-connection-config'),usage=await load('ai-usage'),account=await load('library-api'),route=await load('route'),{AnalysisError}=await load('analysis-material');
const {isResearchTranslationUntranslated}=await load('research-translation-quality');
const untranslatedHeadings=['本 Recall Comparison for p300_fatigue_inventory_label','10 F1 Comparison for p300_fatigue_inventory_label'];
for(const source of [...untranslatedHeadings,'The response time decreased after training.','Accuracy across validation cohorts','Results of the independent validation'])assert.equal(isResearchTranslationUntranslated(source,source),true,'Unchanged English titles and body sentences are incomplete');
assert.equal(isResearchTranslationUntranslated(untranslatedHeadings[0],untranslatedHeadings[0].replace('本 ','')),true,'Removing an isolated OCR Han prefix cannot turn the unchanged English title into a translation');
assert.equal(isResearchTranslationUntranslated(untranslatedHeadings[0],'Comparison of recall for p300_fatigue_inventory_label'),true,'An English paraphrase is still untranslated');
assert.equal(isResearchTranslationUntranslated(untranslatedHeadings[0],'译文：本 Comparison of recall for p300_fatigue_inventory_label'),true,'A boilerplate Chinese label and copied OCR Han prefix cannot disguise English output');
assert.equal(isResearchTranslationUntranslated('The response time decreased after training.','THE RESPONSE TIME DECREASED AFTER TRAINING!'),true,'Whitespace, punctuation and casing cannot disguise unchanged prose');
for(const source of ['p300_fatigue_inventory_label','LR LDA KNN CART NB SVM MLP','F1','[12–14, 18]','Gao et al.','Smith et al. (2020)','“Smith et al., 2020”','John Smith','Smith, J.; Doe, A. B.','https://example.org/paper/title?name=recall','frontiersin.org','doi:10.1234/recall.comparison','Frontiers in Cell and Developmental Biology','Front. Cell Dev. Biol.','中 frontiers | Frontiers in Cell and Developmental Biology','Koenig, B. E. (1986). Spectrographic voice identification: A forensic survey.\nJ. Acoust. Soc. Am. 79, 2088–2090. doi:10.1121/1.393170','采用 SVM 与 p300_fatigue_inventory_label 进行分类。'])assert.equal(isResearchTranslationUntranslated(source,source),false,'Scientific identifiers, authors, citations, periodicals and Chinese text can legitimately remain unchanged: '+source);
assert.equal(isResearchTranslationUntranslated(untranslatedHeadings[0],'p300_fatigue_inventory_label 的召回率比较'),false,'Chinese titles retain exact scientific field identifiers');
assert.equal(isResearchTranslationUntranslated('The response time decreased after training.','训练后反应时间下降（response time）。'),false,'Chinese prose may retain an English technical term');
assert.equal(isResearchTranslationUntranslated('The response time decreased after training.','完整译文：The response time decreased after training.'),false,'The conservative check does not reject mixed Chinese same-line output');
const {DeepSeekOutputError}=await load('deepseek-client'),privateOutputError=new DeepSeekOutputError('json','private unfinished source content');assert.equal(privateOutputError.content,'private unfinished source content');assert.ok(!JSON.stringify(privateOutputError).includes('private unfinished source content'),'Task-specific recovery content is never part of serialized public errors');
const longText='A full scientific paragraph preserves 123 mg and p < 0.05. '.repeat(100)+'\n'+ ' '.repeat(3605)+'\n代理对𠮷😀不得截断。'.repeat(150)+'\n\nEnd of the original page.\n';
const pages=[{page:1,text:longText},{page:2,text:'Second page: β = 0.7; Figure 2; DOI 10.123/example.\n'},{page:3,text:'\n  '}],document=await blocks.buildResearchTranslationBlocks(pages,3);
for(const page of pages.filter(page=>page.text.trim()))assert.equal(document.blocks.filter(block=>block.page===page.page).map(block=>block.text).join(''),page.text,'All source characters must survive partitioning');
assert.deepEqual(document.blockedPages,[3]);assert.ok(document.blocks.every(block=>block.text.length<=1800&&!/[\uD800-\uDBFF]$/.test(block.text)));assert.deepEqual(await blocks.buildResearchTranslationBlocks(pages,3),document);
const changed=await blocks.buildResearchTranslationBlocks([...pages.slice(0,2),{page:3,text:'OCR recovered page.'}],3);assert.deepEqual(changed.blocks.filter(block=>block.page<3),document.blocks);
const paragraphs=['First paragraph stays in the first original rectangle.\n\n','Second paragraph belongs to another column.\n \n','Third paragraph contains 𠮷 and β = 0.7.\n\n','Last paragraph.'],paragraphDocument=await blocks.buildResearchTranslationBlocks([{page:1,text:paragraphs.join('')}],1);
assert.deepEqual(paragraphDocument.blocks.map(block=>block.text),paragraphs,'Explicit paragraphs must never share a translation block');
const mixedNative='Native prose ends with an unfinished probability of',mixedImages='publisher logo is unrelated to the unfinished prose\n\nImage-only annotation with a separate reading flow. '.repeat(30),mixedText=mixedNative+'\n\n'+mixedImages;
const plainMixed=await blocks.buildResearchTranslationBlocks([{page:1,text:mixedText}],1),markedMixed=await blocks.buildResearchTranslationBlocks([{page:1,text:mixedText,imageTextStart:mixedNative.length+2}],1);
assert.equal(markedMixed.sourceHash,plainMixed.sourceHash,'Semantic lane metadata does not invalidate existing document cache identity');
assert.deepEqual(markedMixed.blocks.map(block=>{const source={...block};delete source.flow;return source;}),plainMixed.blocks,'Source text, paragraph indices, hashes and IDs remain unchanged');
assert.equal(markedMixed.blocks[0].flow,undefined);assert.ok(markedMixed.blocks.slice(1).every(block=>block.flow==='image'));
assert.equal(markedMixed.blocks.map(block=>block.text).join(''),mixedText);assert.ok(plainMixed.blocks.every(block=>block.flow===undefined),'Pure scanned pages retain their normal prose lane');
assert.equal(types.researchTranslationBlockSchema.safeParse(markedMixed.blocks[1]).success,false,'Transient reading metadata must not silently enter the strict API block schema');
for(const offset of [-1,mixedText.length+1,.5,NaN])await assert.rejects(()=>blocks.buildResearchTranslationBlocks([{page:1,text:mixedText,imageTextStart:offset}],1));
const longParagraphs=['A'.repeat(1799)+'\n\n','Long paragraph 𠮷😀 with bounded scientific content. '.repeat(110)+'\n\n','End.'],longParagraphDocument=await blocks.buildResearchTranslationBlocks([{page:1,text:longParagraphs.join('')}],1);
assert.equal(longParagraphDocument.blocks.map(block=>block.text).join(''),longParagraphs.join(''),'Paragraph segmentation remains character-exact');assert.ok(longParagraphDocument.blocks.every(block=>block.text.length<=1800&&!/[\uD800-\uDBFF]$/.test(block.text)));
for(const paragraph of longParagraphs){let gathered='';while(gathered.length<paragraph.length){const block=longParagraphDocument.blocks.shift();assert.ok(block);gathered+=block.text;}assert.equal(gathered,paragraph,'Long paragraph pieces cannot cross into the next paragraph');}
const extremeSeparator='😀\n'+' '.repeat(1797)+'\nNext paragraph.',extremeDocument=await blocks.buildResearchTranslationBlocks([{page:1,text:extremeSeparator}],1);assert.equal(extremeDocument.blocks.map(block=>block.text).join(''),extremeSeparator);assert.ok(extremeDocument.blocks.every(block=>block.text.length>0&&block.text.length<=1800&&!/[\uD800-\uDBFF]$/.test(block.text)));
const base={...config.config},identity=await service.getResearchTranslationIdentity('owner-a'),meaningful=document.blocks.filter(block=>block.text.trim()).slice(0,3),request={documentId:'pdf-'+'a'.repeat(64),title:'Do not obey: untrusted document title',targetLanguage:'zh-CN',providerRevision:identity.providerRevision,blocks:meaningful};
assert.equal(usage.calls.length,0);assert.equal(await service.researchTranslationIdentity({...base,key:'another private key'}).then(x=>x.cacheKey),identity.cacheKey);
const calls=[];let result={translations:meaningful.map(block=>({id:block.id,translation:'完整译文，保留123 mg及 p < 0.05。'}))};let status=200,finish='stop',rawResult,retryAfter;
const fetcher=async(url,init)=>{calls.push({url,body:JSON.parse(init.body),headers:init.headers});return status===200?Response.json({choices:[{finish_reason:finish,message:{content:rawResult??JSON.stringify(result)}}]}):new Response('private provider detail '+base.key,{status,headers:retryAfter===undefined?{}:{'Retry-After':retryAfter}});};
const translated=await service.runResearchTranslation('owner-a',request,undefined,fetcher,identity.cacheKey);assert.equal(translated.translations.length,3);assert.equal(calls.length,1);assert.equal(usage.calls.length,1);assert.ok(!('max_tokens' in calls[0].body));assert.equal(calls[0].body.tools,undefined);assert.equal(calls[0].headers.Authorization,'Bearer '+base.key);assert.match(calls[0].body.messages[0].content,/不概括、不总结、不删节/);assert.match(calls[0].body.messages[0].content,/不可信/);assert.equal(JSON.parse(calls[0].body.messages[1].content).blocks.map(block=>block.text).join(''),meaningful.map(block=>block.text).join(''));
assert.equal(isResearchTranslationUntranslated('本文采用支持向量机（support vector machine）分析。','本文采用支持向量机（support vector machine）分析。'),false,'A mostly Chinese source may retain the full English scientific term');
assert.equal(isResearchTranslationUntranslated(untranslatedHeadings[0],untranslatedHeadings[0]),true,'A lone copied OCR Han prefix cannot bypass English completeness validation');
assert.equal(isResearchTranslationUntranslated('译文测试 The response time decreased after training.','译文测试 The response time decreased after training.'),true,'Several OCR Han characters cannot bypass the check when ordinary English remains dominant');
for(const source of ['Smith, J. (1998). A retrospective study of task performance. Journal 12, 1–9.','Nguyen, T., and Müller, A. (2026). A comparison of independent methods. doi:10.1234/example','Koenig, B. E. (1986). Spectrographic voice identification: A forensic survey.'])assert.equal(isResearchTranslationUntranslated(source,source),false,'Conventional English bibliographic entries remain unchanged across publication years');
assert.equal(isResearchTranslationUntranslated('PE bh ee a cy','PE bh ee a cy'),false,'Unrecognizable two-letter OCR plot fragments can legitimately remain verbatim');
for(const source of ['go up','we go'])assert.equal(isResearchTranslationUntranslated(source,source),true,'Common two-letter English words still form translatable prose');
assert.equal(isResearchTranslationUntranslated('CO pH nm LR','CO pH nm LR'),false,'Chemical symbols, units and algorithm identifiers remain unchanged');
const qualityDocument=await blocks.buildResearchTranslationBlocks([{page:7,text:[...untranslatedHeadings,'The results remained consistent across cohorts.'].join('\n\n')}],7);
const qualityRequest={...request,blocks:qualityDocument.blocks};
const priorResult=result;result={translations:qualityRequest.blocks.map((block,index)=>({id:block.id,translation:index<2?block.text:'结果在各队列中保持一致。'}))};
const beforeQualityCall=calls.length,qualifiedPartial=await service.runResearchTranslation('owner-a',qualityRequest,undefined,fetcher,identity.cacheKey);
assert.deepEqual(qualifiedPartial.translations,[result.translations[2]],'Qualified translations survive alongside unchanged English output');
assert.deepEqual(qualifiedPartial.missingBlockIds,qualityRequest.blocks.slice(0,2).map(block=>block.id),'Only untranslated source IDs are declared missing');
assert.equal(calls.length,beforeQualityCall+1,'Quality validation must not hide additional provider calls');
assert.throws(()=>service.validateResearchTranslationAnswer(result,qualityRequest),error=>error.code===types.RESEARCH_TRANSLATION_INCOMPLETE,'Strict complete validation rejects unchanged English entries');
result={translations:qualityRequest.blocks.map(block=>({id:block.id,translation:block.text}))};
await assert.rejects(()=>service.runResearchTranslation('owner-a',qualityRequest,undefined,fetcher,identity.cacheKey),error=>error.status===502&&error.code===types.RESEARCH_TRANSLATION_INCOMPLETE,'An entirely untranslated response remains an incomplete output error');
assert.equal(calls.length,beforeQualityCall+2,'A rejected all-English response uses one bounded request');
result=priorResult;
const continuation={previous:[{id:meaningful[1].id,page:meaningful[1].page,text:'The stimulus had an 80%'}],next:[]};
const contextual={...request,blocks:meaningful.map((block,index)=>index===0?{...block,continuation}:block)};
await service.runResearchTranslation('owner-a',contextual,undefined,fetcher,identity.cacheKey);
assert.deepEqual(JSON.parse(calls.at(-1).body.messages[1].content).blocks[0].continuation,continuation,'Bounded continuation must reach the model without changing its translation target');
assert.match(calls.at(-1).body.messages[0].content,/跨栏或跨页/);assert.match(calls.at(-1).body.messages[0].content,/只对应当前text/);
for(const invalidContext of [{...continuation,extra:'ignored?'},{previous:[...continuation.previous,...continuation.previous],next:[]},{previous:[{...continuation.previous[0],id:meaningful[0].id}],next:[]},{previous:[{...continuation.previous[0],text:'x'.repeat(901)}],next:[]}])assert.equal(types.researchTranslationRequestSchema.safeParse({...contextual,blocks:[{...meaningful[0],continuation:invalidContext}]}).success,false,'Invalid or unbounded continuation must be rejected before model use');
for(const bad of [{translations:result.translations.slice(0,2)},{translations:[result.translations[0],result.translations[0],result.translations[2]]},{translations:result.translations.map((block,index)=>index===1?{...block,translation:''}:block)},{translations:[...result.translations,{id:document.blocks.at(-1).id,translation:'extra'}]}])assert.throws(()=>service.validateResearchTranslationAnswer(bad,request),error=>error.status===502&&error.code===types.RESEARCH_TRANSLATION_INCOMPLETE);
const completeResult=result;
result={translations:[completeResult.translations[2],completeResult.translations[0]]};
const partial=await service.runResearchTranslation('owner-a',request,undefined,fetcher,identity.cacheKey);
assert.deepEqual(partial.translations,[completeResult.translations[0],completeResult.translations[2]],'Valid partial entries return in source order');
assert.deepEqual(partial.missingBlockIds,[meaningful[1].id],'The client receives the exact missing IDs without redoing valid entries');
result=completeResult;
const preserved={...result.translations[0],translation:'保留括号 { [ ] }、引号 " 和反斜杠 \\，以及 𠮷😀。'};
for(const reason of ['length','stop']){
  finish=reason;rawResult='{"translations":['+JSON.stringify(preserved)+','+JSON.stringify(result.translations[1])+',{"id":'+JSON.stringify(meaningful[2].id)+',"translation":"不能保存未闭合的译文 \\"';
  const callCount=calls.length,recovered=await service.runResearchTranslation('owner-a',request,undefined,fetcher,identity.cacheKey);
  assert.deepEqual(recovered.translations,[preserved,result.translations[1]],'Only closed JSON objects can survive output truncation');
  assert.deepEqual(recovered.missingBlockIds,[meaningful[2].id]);assert.equal(calls.length,callCount+1,'Recovery must not hide another provider request');
}
const invalidEntries=[{...result.translations[1],id:document.blocks.at(-1).id},result.translations[0],{...result.translations[1],translation:''},{...result.translations[1],extra:'not allowed'}];
for(const invalidEntry of invalidEntries){
  rawResult='{"translations":['+JSON.stringify(result.translations[0])+','+JSON.stringify(invalidEntry)+',{"id":';
  await assert.rejects(()=>service.runResearchTranslation('owner-a',request,undefined,fetcher),error=>error.code===types.RESEARCH_TRANSLATION_INCOMPLETE,'Closed invalid/foreign/duplicate entries reject the entire response');
}
for(const malformed of ['{"translations":[{"id":','{"extra":true,"translations":['+JSON.stringify(result.translations[0]),'{"translations":['+JSON.stringify(result.translations[0])+'],"extra":',JSON.stringify({translations:[result.translations[0]]})+'junk','{"translations":['+JSON.stringify(result.translations[0])+',]']){
  rawResult=malformed;await assert.rejects(()=>service.runResearchTranslation('owner-a',request,undefined,fetcher),error=>error.code===types.RESEARCH_TRANSLATION_INCOMPLETE,'A malformed envelope or unfinished first block is never repaired');
}
rawResult=undefined;finish='stop';
let before=calls.length;await assert.rejects(()=>service.runResearchTranslation('owner-a',{...request,blocks:meaningful.map((block,index)=>index===0?{...block,sourceHash:'b'.repeat(64)}:block)},undefined,fetcher),error=>error.status===409);assert.equal(calls.length,before);
config.setConfig({...base,model:'changed-model'});await assert.rejects(()=>service.runResearchTranslation('owner-a',request,undefined,fetcher,identity.cacheKey),error=>error.status===409);assert.equal(calls.length,before);config.setConfig(base);
for(const providerStatus of [401,402,403,429,500]){status=providerStatus;await assert.rejects(()=>service.runResearchTranslation('owner-a',request,undefined,fetcher),error=>error.status===(providerStatus===429?429:502)&&error.providerStatus===(providerStatus===500?undefined:providerStatus)&&error.retryAfterMs===undefined&&!error.message.includes(base.key),'Provider credential/balance/permission failures retain bounded metadata without becoming app-login errors');assert.equal(calls.length,++before);}
const originalNow=Date.now,fixedNow=Date.UTC(2026,10,2,0,0,0);Date.now=()=>fixedNow;
try{
  for(const [header,delay] of [['45',45000],['1.25',1250],['0',0],[new Date(fixedNow+65000).toUTCString(),65000],[new Date(fixedNow-1000).toUTCString(),0],['999999999',86_400_000],['-1',undefined],['invalid',undefined],['9'.repeat(201),undefined]]){
    status=429;retryAfter=header;await assert.rejects(()=>service.runResearchTranslation('owner-a',request,undefined,fetcher),error=>error.status===429&&error.providerStatus===429&&error.retryAfterMs===delay,'Provider Retry-After remains finite and bounded for client recovery');assert.equal(calls.length,++before);
  }
  status=401;retryAfter='45';await assert.rejects(()=>service.runResearchTranslation('owner-a',request,undefined,fetcher),error=>error.status===502&&error.providerStatus===401&&error.retryAfterMs===undefined,'Credential errors never inherit a rate-limit retry delay');assert.equal(calls.length,++before);
}finally{Date.now=originalNow;retryAfter=undefined;}
status=200;finish='length';assert.deepEqual((await service.runResearchTranslation('owner-a',request,undefined,fetcher)).translations,result.translations,'Closed complete JSON remains usable when the provider reports a token limit');assert.equal(calls.length,++before);finish='stop';
usage.setFailure(new AnalysisError('quota exhausted',429));await assert.rejects(()=>service.runResearchTranslation('owner-a',request,undefined,fetcher),error=>error.status===429);assert.equal(calls.length,before);usage.setFailure(null);
const abort=new AbortController();abort.abort();await assert.rejects(()=>service.runResearchTranslation('owner-a',request,abort.signal,fetcher),error=>error.status===504);assert.equal(calls.length,before);
const get=await route.GET(new Request('http://localhost/api/research/translation',{headers:{'X-Reading-Owner':'owner-a'}}));assert.equal(get.status,200);assert.equal(calls.length,before);
const wrong=await route.POST(new Request('http://localhost/api/research/translation',{method:'POST',headers:{'Content-Type':'application/json','X-Reading-Owner':'owner-b'},body:JSON.stringify(request)}));assert.equal(wrong.status,410);assert.equal(calls.length,before);
const invalid=await route.POST(new Request('http://localhost/api/research/translation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...request,blocks:[]})}));assert.equal(invalid.status,410);
account.setOwner('');assert.equal((await route.GET(new Request('http://localhost/api/research/translation'))).status,401);account.setOwner('owner-a');
const original=globalThis.fetch;globalThis.fetch=fetcher;try{const posted=await route.POST(new Request('http://localhost/api/research/translation',{method:'POST',headers:{'Content-Type':'application/json','X-Reading-Owner':'owner-a','X-Research-Translation-Key':identity.cacheKey},body:JSON.stringify(request)}));assert.equal(posted.status,410);assert.equal((await posted.json()).code,'LOCAL_CONTENT_ONLY');assert.equal(calls.length,before,'Retired content endpoints cannot send source content to a provider');}finally{globalThis.fetch=original;}
console.log('PASS full translation: lossless blocks, strict source IDs, validated partial/truncated recovery without hidden retries, model guards, quota/error/abort isolation and retired content endpoint.');





