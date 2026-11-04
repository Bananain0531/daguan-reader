import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';

const output=path.resolve('.sites-runtime/reader-error-tests');fs.mkdirSync(output,{recursive:true});
function compile(source,name){
  const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${id==='react'?'./react-fixture.mjs':id==='react/jsx-runtime'?'./jsx-fixture.mjs':id==='lucide-react'||id==='@/components/ui/button'?'./ui-fixture.mjs':id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
for(const name of ['reader-error-message','reader-json','favorite-types','favorite-dictionary','word-lexeme','analysis-types','word-review','ai-provider-presets'])compile('lib/'+name+'.ts',name);
compile('components/use-favorites.ts','use-favorites');compile('components/word-review.tsx','review-component');
fs.writeFileSync(path.join(output,'jsx-fixture.mjs'),`export const Fragment=Symbol('Fragment');export function jsx(type,props,key){return {type,props:props||{},key};}export const jsxs=jsx;`);
fs.writeFileSync(path.join(output,'ui-fixture.mjs'),`import {jsx} from './jsx-fixture.mjs';export function Button(props){return jsx('button',props);}export const ChevronLeft=()=>null,Check=ChevronLeft,RotateCcw=ChevronLeft,LoaderCircle=ChevronLeft,BookOpen=ChevronLeft;`);
// Local hook host exercises the real favorites/review consumers, including
// a saved favorite followed by a provider failure and a successful retry.
fs.writeFileSync(path.join(output,'react-fixture.mjs'),`
let host;
export function useState(initial){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot){slot=current.slots[index]={kind:'state',value:typeof initial==='function'?initial():initial};slot.set=next=>{if(!current.mounted)return;const value=typeof next==='function'?next(slot.value):next;if(!Object.is(value,slot.value)){slot.value=value;current.schedule();}};}return [slot.value,slot.set];}
export function useRef(initial){const current=host,index=current.cursor++;return current.slots[index]||(current.slots[index]={current:initial});}
export function useCallback(callback,deps){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot)slot=current.slots[index]={kind:'memo'};if(!slot.deps||deps.length!==slot.deps.length||deps.some((value,i)=>!Object.is(value,slot.deps[i]))){slot.deps=deps;slot.value=callback;}return slot.value;}
export function useEffect(effect,deps){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot)slot=current.slots[index]={kind:'effect'};if(!slot.deps||deps.length!==slot.deps.length||deps.some((value,i)=>!Object.is(value,slot.deps[i]))){slot.deps=deps;current.effects.push(()=>{slot.cleanup?.();slot.cleanup=effect();});}}
export function createRenderer(fn,args){const current={fn,args,slots:[],effects:[],cursor:0,mounted:true,queued:false,renders:0,value:null,schedule(){if(this.queued||!this.mounted)return;this.queued=true;queueMicrotask(()=>{this.queued=false;if(this.mounted)this.render();});},render(){if(++this.renders>200)throw new Error('Unexpected consumer render loop');this.cursor=0;this.effects=[];const previous=host;host=this;try{this.value=this.fn(...this.args);}finally{host=previous;}for(const effect of this.effects)effect();},unmount(){this.mounted=false;for(const slot of this.slots)if(slot.kind==='effect')slot.cleanup?.();}};current.render();return current;}
`);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{readerErrorMessage}=await load('reader-error-message'),{createRenderer}=await load('react-fixture'),{useFavorites}=await load('use-favorites'),{default:WordReview}=await load('review-component');
for(const [message,reason] of [
  ['DeepSeek 账号余额不足，请在开放平台检查额度。','余额不足'],
  ['DeepSeek 响应超时，请稍后重试。','响应超时'],
  ['deepseek-v4-pro 请求过于频繁，请稍后重试。','请求过于频繁'],
  ['DeepSeek · deepseek-flash 服务暂时繁忙，请稍后重试。','暂时繁忙'],
  ['暂时无法连接 DeEpSeEk V4 Pro，请检查网络后重试。','检查网络'],
  ['DeepSeek 未完成本次解析，请重试。','未完成本次解析'],
]){const result=readerErrorMessage(message);assert.match(result,new RegExp(reason));assert.doesNotMatch(result,/deepseek|v4 pro|flash/i);assert.match(result,/解析服务/);}
assert.equal(readerErrorMessage('当前环境还未配置 DeepSeek 密钥。本地请填写 .dev.vars；线上需要单独配置站点密钥。'),'解析服务暂未配置，请联系管理员。');
assert.equal(readerErrorMessage('DeepSeek 密钥无效，请检查配置。'),'解析服务连接配置异常，请联系管理员。');
for(const message of ['今日调用额度已用完，明天自动继续；已完成的笔记会保留。','AI 调用较频繁，请稍等一分钟再试。','总结过长，请精简为短摘要。','书籍已移除，请重新导入。'])assert.equal(readerErrorMessage(message),message,'Non-provider failures and their recovery instructions remain intact');
assert.equal(readerErrorMessage(null,'收藏暂时无法连接。'),'收藏暂时无法连接。');assert.equal(readerErrorMessage(new Error(' '),'复习暂时无法连接。'),'复习暂时无法连接。');
const original=Object.assign(new Error('DeepSeek 请求过于频繁，请稍后重试。'),{status:429,retryAfterMs:60000}),originalMessage=original.message;readerErrorMessage(original);assert.equal(original.message,originalMessage);assert.equal(original.status,429);assert.equal(original.retryAfterMs,60000,'Presentation cannot alter request status or retry metadata');

const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}}),flush=async()=>{for(let turn=0;turn<35;turn++)await Promise.resolve();};
const saved={id:'saved-word',bookId:'book-A',kind:'word',bookTitle:'Book A',chapterTitle:'One',text:'bank',meaning:'',context:'She stood by the bank.',anchor:null,createdAt:1,available:true,details:{}};
let translateAttempts=0,putRequests=0,reviewError='DeepSeek 响应超时，请稍后重试。';
globalThis.fetch=async(url,init={})=>{
  if(url==='/api/favorites'&&!init.method)return json({favorites:[]});
  if(url==='/api/favorites'&&init.method==='PUT'){putRequests++;return json({favorite:saved,translationError:'DeepSeek · deepseek-v4-pro 账号余额不足，请稍后重试。'});}
  if(url==='/api/favorites/saved-word/translate'){
    translateAttempts++;if(translateAttempts===1)return json({error:'deepseek-flash 请求过于频繁，请稍后重试。'},429);
    return json({favorite:{...saved,meaning:'河岸',details:{ai:{primary:'河岸',mode:'deepseek',model:'deepseek-flash',lexeme:{headword:'bank',pos:'n.'},modules:[]}}}});
  }
  if(url==='/api/favorites/saved-word'&&init.method==='DELETE')return json({});
  if(url==='/api/reviews')return reviewError?json({error:reviewError},504):json({items:[],now:1});
  throw new Error('Unexpected local fixture URL: '+url);
};
const favorites=createRenderer(useFavorites,['ready']);await flush();await favorites.value.toggle({bookId:'book-A',kind:'word',word:'bank',meaning:''});await flush();
assert.equal(putRequests,1);assert.equal(favorites.value.items[0].id,saved.id,'A provider failure cannot discard the already saved favorite');assert.equal(favorites.value.failedId,saved.id);assert.match(favorites.value.error,/已收藏.*余额不足/);assert.doesNotMatch(favorites.value.error,/deepseek|v4-pro|flash/i);assert.equal(favorites.value.busy,false);
await favorites.value.translate(saved.id);await flush();assert.match(favorites.value.error,/请求过于频繁/);assert.doesNotMatch(favorites.value.error,/deepseek|flash/i);assert.equal(favorites.value.failedId,saved.id);assert.equal(favorites.value.items[0].id,saved.id);
await favorites.value.translate(saved.id);await flush();assert.equal(favorites.value.error,'');assert.equal(favorites.value.failedId,'');assert.equal(favorites.value.items[0].meaning,'河岸');assert.equal(favorites.value.items[0].details.ai.model,'deepseek-flash','Internal model metadata remains unchanged');assert.equal(translateAttempts,2,'The UI retry makes exactly the requested calls');await favorites.value.remove(saved.id);await flush();assert.equal(favorites.value.items.length,0);favorites.unmount();
function nodes(value){if(value==null||typeof value==='boolean')return [];if(Array.isArray(value))return value.flatMap(nodes);if(typeof value!=='object')return [value];if(typeof value.type==='function')return nodes(value.type(value.props));return [value,...nodes(value.props?.children)];}
const text=value=>nodes(value).filter(item=>typeof item==='string'||typeof item==='number').join('');
const review=createRenderer(WordReview,[{bookId:null,untranslated:0,onBack(){}}]);await flush();assert.match(text(review.value),/响应超时/);assert.doesNotMatch(text(review.value),/deepseek/i);
reviewError='';nodes(review.value).find(node=>typeof node==='object'&&node.type==='button'&&text(node)==='重新读取复习列表').props.onClick();await flush();assert.doesNotMatch(text(review.value),/响应超时/);assert.match(text(review.value),/还没有可复习的单词/);review.unmount();
console.log('PASS: useful failure causes remain visible without provider/model names; status and metadata are unchanged; saved favorites and explicit retry/review recovery work.');
