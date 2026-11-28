import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
const output=path.resolve('.sites-runtime/analysis-mode-tests');fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(path.join(output,'mode.mjs'),ts.transpileModule(fs.readFileSync('lib/analysis-mode.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
const {initialAnalysisMode}=await import(pathToFileURL(path.join(output,'mode.mjs')));
// Old browser preferences cannot override the server's available analysis.
assert.equal(initialAnalysisMode(true,null),'deepseek');
assert.equal(initialAnalysisMode(true,'invalid-old-value'),'deepseek');
assert.equal(initialAnalysisMode(true,'deepseek'),'deepseek');
assert.equal(initialAnalysisMode(true,'demo'),'deepseek');
for(const saved of [null,'deepseek','demo','invalid-old-value'])assert.equal(initialAnalysisMode(false,saved),'demo');
function compile(source,name){
  const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>{
      const target=id==='react'?'./react-fixture.mjs':id==='react/jsx-runtime'?'./jsx-fixture.mjs':id==='lucide-react'?'./ui-fixture.mjs':
        id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id==='@/components/ui/button'||id==='@/components/ui/sheet'?'./ui-fixture.mjs':
        id==='./character-relationships'?'./character-component.mjs':id.startsWith('./')&&source.startsWith('components/')?'./empty-component.mjs':id.startsWith('./')?id+'.mjs':id;
      return `from '${target}'`;
    });
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
for(const name of ['analysis-mode','analysis-types','analysis-material','nearby-analysis','nearby-response','book-content','reader-json','reader-error-message','summary-progress','book-preparation-types','character-relationships','sample-book','ai-provider-presets','ai-connection-events','word-lexeme','reading-workspace-session'])compile('lib/'+name+'.ts',name);
compile('components/analysis-panel.tsx','panel');compile('components/character-relationships.tsx','character-component');
// Run the actual panel with React's dependency/cleanup contracts, local HTTP
// fixtures and inert presentation components. No provider or secret is used.
fs.writeFileSync(path.join(output,'jsx-fixture.mjs'),`export const Fragment=Symbol('Fragment');export function jsx(type,props,key){return {type,props:props||{},key};}export const jsxs=jsx;`);
fs.writeFileSync(path.join(output,'ui-fixture.mjs'),`import {jsx} from './jsx-fixture.mjs';export function Button(props){return jsx('button',props);}export const Sparkles=()=>null,Settings2=Sparkles,LoaderCircle=Sparkles,Bookmark=Sparkles,BookmarkCheck=Sparkles;`);
fs.writeFileSync(path.join(output,'empty-component.mjs'),`export default function Empty(){return null;}export const AIConfigurationAction=Empty, SpoilerOption=Empty, DepthExcerpt=Empty, excerptLocation=()=>'';`);
for (const directory of ['local-data', 'local-assist']) fs.mkdirSync(path.join(output, directory), {recursive: true});
fs.writeFileSync(path.join(output,'local-data/database.mjs'), "export const activeLocalWorkspace=()=>'synthetic-analysis-workspace';");
fs.writeFileSync(path.join(output,'local-assist/transport.mjs'), "export const localAssistSettingsRequest=()=>fetch('/api/analysis/settings').then(response=>response.json());");
fs.writeFileSync(path.join(output,'local-assist/reading.mjs'), `export const localReadingFetch=(_book,input)=>fetch('/api/analysis',{method:'POST',body:JSON.stringify(input)});export const runLocalSummary=(_book,input)=>localReadingFetch(_book,input).then(response=>response.json());`);
fs.writeFileSync(path.join(output,'react-fixture.mjs'),`
let host;
export function useState(initial){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot){slot=current.slots[index]={kind:'state',value:typeof initial==='function'?initial():initial};slot.set=next=>{if(!current.mounted)return;const value=typeof next==='function'?next(slot.value):next;if(!Object.is(value,slot.value)){slot.value=value;current.schedule();}};}return [slot.value,slot.set];}
export function useRef(initial){const current=host,index=current.cursor++;return current.slots[index]||(current.slots[index]={current:initial});}
export function useMemo(factory,deps){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot)slot=current.slots[index]={kind:'memo'};if(!slot.deps||deps.length!==slot.deps.length||deps.some((value,i)=>!Object.is(value,slot.deps[i]))){slot.deps=deps;slot.value=factory();}return slot.value;}
export function useCallback(callback,deps){return useMemo(()=>callback,deps);}
export function useEffect(effect,deps){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot)slot=current.slots[index]={kind:'effect'};if(!slot.deps||deps.length!==slot.deps.length||deps.some((value,i)=>!Object.is(value,slot.deps[i]))){slot.deps=deps;current.effects.push(()=>{slot.cleanup?.();slot.cleanup=effect();});}}
export const useLayoutEffect=useEffect;
export function createRenderer(fn,props){const current={fn,props,slots:[],effects:[],cursor:0,mounted:true,queued:false,renders:0,value:null,schedule(){if(this.queued||!this.mounted)return;this.queued=true;queueMicrotask(()=>{this.queued=false;if(this.mounted)this.render();});},render(){if(++this.renders>200)throw new Error('Unexpected panel render loop');this.cursor=0;this.effects=[];const previous=host;host=this;try{this.value=this.fn(this.props);}finally{host=previous;}for(const effect of this.effects)effect();},unmount(){this.mounted=false;for(const slot of this.slots)if(slot.kind==='effect')slot.cleanup?.();}};current.render();return current;}
`);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{default:AnalysisPanel}=await load('panel'),{createRenderer}=await load('react-fixture'),{defaultAnalysisSettings}=await load('analysis-types'),{sampleBook}=await load('sample-book');
function nodes(value){if(value==null||typeof value==='boolean')return [];if(Array.isArray(value))return value.flatMap(nodes);if(typeof value!=='object')return [value];if(typeof value.type==='function')return nodes(value.type(value.props));return [value,...nodes(value.props?.children)];}
const text=value=>nodes(value).filter(item=>typeof item==='string'||typeof item==='number').join(''),find=(view,predicate)=>nodes(view.value).find(item=>typeof item==='object'&&predicate(item)),flush=async()=>{for(let turn=0;turn<35;turn++)await Promise.resolve();};
// Account-connection effects subscribe to browser events even without an owner.
globalThis.window=new EventTarget();
let storageReads=0;globalThis.localStorage={getItem(key){storageReads++;return key.endsWith('mode')?'demo':'deepseek-v4-pro';},setItem(){throw new Error('Hidden settings must not write a model preference');}};
let serverConnection={configured:true,model:'deepseek-flash'},analysisError='',analysisCalls=[];
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
globalThis.fetch=async(url,init={})=>{
  if(url==='/api/analysis/settings')return json({settings:defaultAnalysisSettings,connection:serverConnection});
  if(url==='/api/analysis/connection'&&init.method!=='POST')return json({connection:serverConnection});
  if(url==='/api/analysis/jobs')return json({});
  if(url==='/api/analysis'){
    const input=JSON.parse(init.body);analysisCalls.push(input);if(analysisError)return json({error:analysisError},502);
    return json({result:{task:input.task,mode:input.mode,model:input.model,cached:true,summaryMemory:{total:5,reused:4},title:'解析结果',primary:'河岸',source:'',range:'',modules:input.task==='summary'?[{label:'角色关系',items:[{text:'Mara：持信等待。',citation:'c1p1',character:{name:'Mara'}},{text:'Mara：履行承诺。',citation:'c1p2',character:{name:'Mara'}}]}]:[{label:'原形与词性',items:[{text:'bank n.',entry:{headword:'bank',pos:'n.'},citation:'c1p1'}]}]}});
  }
  throw new Error('Unexpected local fixture URL: '+url);
};
const props={panel:'word',book:sampleBook,chapter:0,page:0,word:'bank',sentence:'',anchor:null,onExample(){},onLocate(){},favoriteSentence:false,favoriteBusy:false,onFavoriteSentence(){},onWordMeaning(){}};
const configured=createRenderer(AnalysisPanel,props);await flush();find(configured,node=>node.props.className==='analysis-run').props.onClick();await flush();
assert.equal(analysisCalls.at(-1).mode,'deepseek','Old demo preference cannot disable configured analysis');assert.equal(analysisCalls.at(-1).model,'deepseek-flash','The request uses the configured Flash model');assert.equal(storageReads,0,'Hidden model/mode preferences must not be consulted');
assert.doesNotMatch(text(configured.value),/DeepSeek|deepseek|复用|分段摘要|非实时|按需分析原文/);assert.ok(find(configured,node=>node.type==='small'),'Other modules still show their original citations');
assert.equal(find(configured,node=>node.props['aria-label']==='AI 输出设置'),undefined);
assert.equal(nodes(configured.value).filter(node=>typeof node==='object'&&node.type==='select').length,0);assert.doesNotMatch(text(configured.value),/分析方式|模型|密钥|\.dev\.vars|计费|设置按当前账号保存/);
// A save in shared reading settings broadcasts the new connection to the existing panel.
const beforeConnectionSave=analysisCalls.length;
const {AI_CONNECTION_CHANGED}=await load('ai-connection-events');
const updated={configured:true,source:'custom',model:'fixture-custom-model',revision:'fixture-provider-revision',service:'deepseek'};
window.dispatchEvent(new CustomEvent(AI_CONNECTION_CHANGED,{detail:updated}));
await flush();assert.doesNotMatch(text(configured.value),/解析结果/,'Saving a different connection clears the previous result');
find(configured,node=>node.props.className==='analysis-run').props.onClick();await flush();
assert.equal(analysisCalls.length,beforeConnectionSave+1,'The prior connection result is not reused');
assert.equal(analysisCalls.at(-1).mode,'deepseek');assert.equal(analysisCalls.at(-1).model,'fixture-custom-model');assert.equal(analysisCalls.at(-1).connectionRevision,'fixture-provider-revision');
serverConnection={configured:true,source:'custom',model:'deepseek-flash',revision:'updated-model'};
window.dispatchEvent(new CustomEvent(AI_CONNECTION_CHANGED,{detail:serverConnection}));await flush();
find(configured,node=>node.props.className==='analysis-run').props.onClick();await flush();
assert.equal(analysisCalls.at(-1).model,'deepseek-flash','Subsequent changes use the current model');assert.equal(analysisCalls.at(-1).connectionRevision,'updated-model');configured.unmount();
analysisError='DeepSeek · deepseek-v4-pro 响应超时，请稍后重试。';const failedAnalysis=createRenderer(AnalysisPanel,{...props,word:'letter'});await flush();find(failedAnalysis,node=>node.props.className==='analysis-run').props.onClick();await flush();assert.match(text(failedAnalysis.value),/响应超时/);assert.doesNotMatch(text(failedAnalysis.value),/DeepSeek|deepseek|v4-pro/);const failedCalls=analysisCalls.length;analysisError='';find(failedAnalysis,node=>node.type==='button'&&text(node)==='重试解析').props.onClick();await flush();assert.equal(analysisCalls.length,failedCalls+1,'A display-only error change preserves the explicit retry request');assert.doesNotMatch(text(failedAnalysis.value),/响应超时/);assert.match(text(failedAnalysis.value),/解析结果/);failedAnalysis.unmount();
const summary=createRenderer(AnalysisPanel,{...props,panel:'summary'});await flush();find(summary,node=>node.props.className==='analysis-run').props.onClick();await flush();assert.equal(nodes(summary.value).filter(node=>typeof node==='object'&&node.props.className==='character-card').length,1,'Repeated relationship lines share one character card');assert.doesNotMatch(text(summary.value),/第\s*\d+\s*段|c1p\d|复用|分段摘要|版权、出版信息/);summary.unmount();
serverConnection={configured:false,model:'deepseek-flash'};const sample=createRenderer(AnalysisPanel,props);await flush();find(sample,node=>node.props.className==='analysis-run').props.onClick();await flush();assert.equal(analysisCalls.at(-1).mode,'demo','No-key environments keep working built-in examples');sample.unmount();
analysisError='这段原文还没有内置解析。';const missingSample=createRenderer(AnalysisPanel,{...props,word:'unavailable'});await flush();find(missingSample,node=>node.props.className==='analysis-run').props.onClick();await flush();assert.match(text(missingSample.value),/没有内置解析/);assert.equal(find(missingSample,node=>node.type==='button'&&text(node)==='配置 AI 接口'),undefined);missingSample.unmount();
assert.equal(storageReads,0);
console.log('PASS: model routing, saved connection model/revision propagation, usable built-in fallback, hidden technical UI and character-card integration.');
