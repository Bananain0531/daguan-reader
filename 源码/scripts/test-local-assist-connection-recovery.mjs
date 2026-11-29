import assert from 'node:assert/strict';
import {build} from 'esbuild';

// Real connection/transport and panel code; only storage, presentation and
// HTTP are synthetic. No server, credential, database or provider is accessed.
const originalFetch=globalThis.fetch,originalWindow=globalThis.window;
const state={records:new Map(),requests:[],provider:undefined,localSetHook:undefined,analysisCalls:0};
globalThis.__connectionRecoveryTest=state;
const valid={source:'platform',configured:true,model:'deepseek-flash',revision:'platform',hasKey:true,platformConfigured:true};
const json=(value,status=200)=>Response.json(value,{status});
const check=(name,task)=>Promise.resolve().then(task).then(()=>console.log('PASS '+name));
const importCode=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const fixture=(name,resolve)=>({name,setup(builder){
  builder.onResolve({filter:/.*/},args=>{const source=resolve(args.path,args);return source===undefined?undefined:{path:args.path,namespace:name,pluginData:source};});
  builder.onLoad({filter:/.*/,namespace:name},args=>({contents:args.pluginData,loader:'js'}));
}});
const database=`const state=globalThis.__connectionRecoveryTest;export const activeLocalWorkspace=()=> 'synthetic-workspace';export const localGet=async(owner,key)=>state.records.get(owner+':'+key);export const localSet=async(owner,key,value)=>{await state.localSetHook?.();state.records.set(owner+':'+key,value);};`;
const logicBuild=await build({stdin:{contents:`export * from './lib/local-assist/connection';export * from './lib/local-assist/transport';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node',target:'es2022',plugins:[fixture('logic-fixtures',id=>id.endsWith('/local-data/database')?database:id.endsWith('/app-update/activity')?'export const beginUpdateSensitiveActivity=()=>()=>{};':id.endsWith('/content-index')?'export const hashContent=async value=>JSON.stringify(value);':undefined)]});
const logic=await importCode(logicBuild.outputFiles[0].text);state.logic=logic;
globalThis.fetch=async(url,init={})=>{
  state.requests.push({url,method:init.method||'GET',signal:init.signal});
  if(url==='/api/analysis/provider')return state.provider(init);
  if(url==='/api/assist/v2')return json({result:{primary:'Synthetic only'}});
  throw Error('Unexpected synthetic route '+url);
};
function reset(){state.records.clear();state.requests=[];state.localSetHook=undefined;state.provider=async()=>json({connection:valid});}

try{
  await check('401 and 503 remain actionable errors; a later explicit read recovers',async()=>{
    for(const [status,message]of [[401,'请先登录，再使用阅读助手。'],[503,'账号服务暂时无法连接，请稍后重试。']]){
      reset();state.provider=async()=>json({error:message},status);
      await assert.rejects(logic.localAssistSettingsRequest('/api/analysis/settings'),error=>error.status===status&&error.message===message);
      assert.equal(state.records.size,0);assert.equal(state.requests.length,1,'No hidden retry');
      state.provider=async()=>json({connection:valid});
      const result=await logic.localAssistSettingsRequest('/api/analysis/settings');
      assert.equal(result.connection.configured,true);assert.equal(state.requests.length,2);
      assert.equal(state.requests.filter(request=>request.url==='/api/assist/v2').length,0);
    }
  });
  await check('an explicit unconfigured response is distinct from connection failure',async()=>{
    reset();state.provider=async()=>json({connection:{...valid,configured:false,hasKey:false,platformConfigured:false}});
    assert.equal((await logic.localAssistSettingsRequest('/api/analysis/settings')).connection.configured,false);
    state.provider=async()=>json({});await assert.rejects(logic.localConnectionInfo(),error=>error.status===502&&/无效/.test(error.message));
    state.provider=async()=>{throw new TypeError('Failed to fetch');};await assert.rejects(logic.localConnectionInfo(),/AI 服务暂时无法连接/);
  });
  await check('pre-abort and in-flight abort cancel provider reads and never submit AI',async()=>{
    reset();const aborted=new AbortController();aborted.abort();
    await assert.rejects(logic.assistFetch({task:'preprocess'},{signal:aborted.signal}),{name:'AbortError'});assert.equal(state.requests.length,0);
    for(const kind of ['settings','assist']){
      reset();const abort=new AbortController();let started;
      const ready=new Promise(resolve=>{started=resolve;});
      state.provider=init=>new Promise((_resolve,reject)=>{assert.equal(init.signal,abort.signal);init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});started();});
      const operation=kind==='settings'?logic.localAssistSettingsRequest('/api/analysis/settings',{signal:abort.signal}):logic.assistFetch({task:'preprocess'},{signal:abort.signal});
      const rejected=assert.rejects(operation,{name:'AbortError'});await ready;abort.abort();await rejected;
      assert.deepEqual(state.requests.map(request=>request.url),['/api/analysis/provider']);assert.equal(state.records.size,0);
    }
  });
  await check('abort between connection resolution and AI submission prevents POST',async()=>{
    reset();const abort=new AbortController();state.localSetHook=()=>abort.abort();
    await assert.rejects(logic.assistFetch({task:'research'},{signal:abort.signal}),{name:'AbortError'});
    assert.deepEqual(state.requests.map(request=>request.url),['/api/analysis/provider']);
  });
  await check('one requested AI operation makes exactly one POST',async()=>{
    reset();const response=await logic.assistFetch({task:'research'});await response.json();
    assert.deepEqual(state.requests.map(request=>[request.url,request.method]),[['/api/analysis/provider','GET'],['/api/assist/v2','POST']]);
  });

  const summaryBuild=await build({stdin:{contents:`export {runLocalSummary} from './lib/local-assist/reading';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node',target:'es2022',plugins:[fixture('summary-fixtures',id=>{
    if(id.endsWith('/local-data/database'))return database;
    if(id==='./connection')return `export const localConnectionInfo=(...args)=>globalThis.__connectionRecoveryTest.logic.localConnectionInfo(...args);export const withLocalConnection=(...args)=>globalThis.__connectionRecoveryTest.logic.withLocalConnection(...args);`;
    if(id==='./transport')return `export const assistFetch=()=>{throw Error('Unexpected ordinary reading');};`;
    if(id==='../content-index')return `export const hashContent=async value=>JSON.stringify(value);`;
    if(id==='../analysis-material')return `export const prepareAnalysisMaterial=()=>({task:'summary',range:'Synthetic chapter',paragraphs:[{id:'p1',text:'Synthetic summary input'}]});export const bookThroughSelection=book=>book;`;
    if(id==='../nearby-analysis')return `export const nearbyMaterial=()=>({});`;
    if(id==='./retrieval-worker?worker')return `export default class Worker {}`;
    if(id==='./retrieval-core')return `export const createLocalIndex=()=>({});export const retrieveEvidence=()=>({});`;
    if(id==='./preprocessing')return `export const lookupPreparedReading=()=>undefined;`;
    if(id==='../analysis-demo')return `export const analyzeDemo=()=>{throw Error('Summary must not fall back to demo');};`;
    return undefined;
  })]});
  const {runLocalSummary}=await importCode(summaryBuild.outputFiles[0].text);
  globalThis.window=new EventTarget();
  await check('summary cancellation reaches both initial and per-batch connection reads with zero AI POSTs',async()=>{
    for(const pendingRead of [1,2]){
      reset();const abort=new AbortController();let started,count=0;const ready=new Promise(resolve=>{started=resolve;});
      state.provider=init=>{assert.equal(init.signal,abort.signal);if(++count!==pendingRead)return Promise.resolve(json({connection:valid}));return new Promise((_resolve,reject)=>{init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});started();});};
      const rejected=assert.rejects(runLocalSummary({}, {task:'summary',mode:'deepseek'}, {signal:abort.signal}),{name:'AbortError'});
      await ready;abort.abort();await rejected;
      assert.equal(state.requests.length,pendingRead);assert.ok(state.requests.every(request=>request.url==='/api/analysis/provider'));
    }
  });

  const hooks=`let host;export function useState(initial){const h=host,i=h.cursor++;let s=h.slots[i];if(!s){s=h.slots[i]={kind:'state',value:typeof initial==='function'?initial():initial};s.set=next=>{if(!h.mounted)return;const value=typeof next==='function'?next(s.value):next;if(!Object.is(value,s.value)){s.value=value;h.schedule();}};}return[s.value,s.set];}
  export function useRef(initial){const h=host,i=h.cursor++;return h.slots[i]||(h.slots[i]={current:initial});}
  export function useMemo(fn,deps){const h=host,i=h.cursor++;let s=h.slots[i];if(!s)s=h.slots[i]={kind:'memo'};if(!s.deps||deps.some((d,i)=>!Object.is(d,s.deps[i]))){s.deps=deps;s.value=fn();}return s.value;}
  export const useCallback=(fn,deps)=>useMemo(()=>fn,deps);
  export function useEffect(fn,deps){const h=host,i=h.cursor++;let s=h.slots[i];if(!s)s=h.slots[i]={kind:'effect'};if(!s.deps||deps.some((d,i)=>!Object.is(d,s.deps[i]))){s.deps=deps;h.effects.push(()=>{s.cleanup?.();s.cleanup=fn();});}}
  export function createRenderer(fn,props){const h={fn,props,cursor:0,slots:[],effects:[],mounted:true,queued:false,renders:0,value:null,schedule(){if(this.queued||!this.mounted)return;this.queued=true;queueMicrotask(()=>{this.queued=false;if(this.mounted)this.render();});},render(){if(++this.renders>200)throw Error('Render loop');this.cursor=0;this.effects=[];const previous=host;host=this;try{this.value=this.fn(this.props);}finally{host=previous;}for(const effect of this.effects)effect();},unmount(){this.mounted=false;for(const s of this.slots)if(s.kind==='effect')s.cleanup?.();}};h.render();return h;}`;
  const jsx=`export const Fragment=Symbol('Fragment');export const jsx=(type,props,key)=>({type,props:props||{},key});export const jsxs=jsx;`;
  const inert=`export default function Inert(){return null;}`;
  const symbols={
    '@/lib/local-data/database':database,
    '@/lib/local-assist/transport':`export const localAssistSettingsRequest=(...args)=>globalThis.__connectionRecoveryTest.logic.localAssistSettingsRequest(...args);`,
    '@/lib/reading-workspace-session':`export const workspaceBookRevision=()=> 'synthetic-revision';export const getWorkspaceSession=()=>undefined;export const setWorkspaceSession=()=>{};`,
    '@/lib/book-content':`export const bookLayout=()=>({sections:[{index:0,title:'Chapter'}]});export const readingLocationLabel=()=> 'Chapter';`,
    '@/lib/ai-connection-events':`export const AI_CONNECTION_CHANGED='test:changed',AI_CONNECTION_REFRESH='test:refresh';export const watchAIConnectionRevision=()=>()=>{};export const refreshAIConnectionOnConflict=()=>{};`,
    '@/lib/local-assist/reading':`export const localReadingFetch=()=>{globalThis.__connectionRecoveryTest.analysisCalls++;throw Error('No paid task is expected');};export const runLocalSummary=localReadingFetch;`,
    '@/lib/nearby-analysis':`export const nearbyContext=()=>({});export const nearbyIdentity=()=>'';export const nearbyMaterial=()=>({});`,
    '@/lib/nearby-response':`export const readNearbyResponse=()=>({});`,
    '@/lib/summary-progress':`export const summaryProgressSchema={};export const waitForSummaryRetry=()=>{};`,
    '@/lib/book-preparation-types':`export const validPreparation=()=>null;`,
    '@/lib/word-lexeme':`export const wordLexemeFromAnalysis=()=>null;`,
  };
  const uiBuild=await build({stdin:{contents:`export {default as AnalysisPanel} from './components/analysis-panel';export {createRenderer} from 'react';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node',target:'es2022',jsx:'automatic',plugins:[fixture('panel-fixtures',(id,args)=>{
    if(id==='react')return hooks;if(id==='react/jsx-runtime')return jsx;
    if(id==='lucide-react')return `export const Sparkles=()=>null,Settings2=Sparkles,LoaderCircle=Sparkles,Bookmark=Sparkles,BookmarkCheck=Sparkles;`;
    if(id==='@/components/ui/button')return `export const Button=props=>({type:'button',props});`;
    if(id==='@/components/ui/sheet')return `export const Sheet=props=>props.open?props.children:null;export const SheetContent=props=>props.children;export const SheetHeader=SheetContent,SheetTitle=SheetContent,SheetDescription=SheetContent;`;
    if(symbols[id])return symbols[id];
    if(args.importer.endsWith('analysis-panel.tsx')&&id.startsWith('./'))return inert;
    return undefined;
  })]});
  const {AnalysisPanel,createRenderer}=await importCode(uiBuild.outputFiles[0].text);
  const nodes=value=>value==null||typeof value==='boolean'?[]:Array.isArray(value)?value.flatMap(nodes):typeof value!=='object'?[value]:typeof value.type==='function'?nodes(value.type(value.props)):[value,...nodes(value.props?.children)];
  const text=value=>nodes(value).filter(value=>typeof value==='string'||typeof value==='number').join('');
  const button=(view,label)=>nodes(view.value).find(node=>node?.type==='button'&&text(node.props.children).includes(label));
  const flush=async()=>{for(let i=0;i<70;i++)await Promise.resolve();};
  const props={panel:'word',book:{id:'synthetic',title:'Synthetic',format:'TXT',chapters:[{title:'Chapter',paragraphs:['A synthetic sentence.']}]},chapter:0,page:0,word:'synthetic',sentence:'',anchor:null,onExample(){},onOpenExample(){},onLocate(){},favoriteSentence:false,favoriteBusy:false,onFavoriteSentence(){},onWordMeaning(){}};
  globalThis.window=new EventTarget();
  await check('all three AI panels display real connection errors and an explicit recovery button',async()=>{
    for(const panel of ['word','sentence','summary'])for(const [status,message]of [[401,'请先登录，再使用阅读助手。'],[503,'账号服务暂时无法连接，请稍后重试。']]){
      reset();state.provider=async()=>json({error:message},status);
      const view=createRenderer(AnalysisPanel,{...props,panel,sentence:'A synthetic sentence.'});await flush();
      assert.ok(text(view.value).includes(message));assert.doesNotMatch(text(view.value),/仅提供内置示例/);
      const run=nodes(view.value).find(node=>node?.type==='button'&&node.props.className==='analysis-run');assert.equal(run.props.disabled,true);
      const retry=button(view,'重新连接 AI 服务');assert.ok(retry);
      state.provider=async()=>json({connection:valid});retry.props.onClick();await flush();
      assert.equal(text(view.value).includes(message),false);assert.equal(button(view,'重新连接 AI 服务'),undefined);
      assert.equal(nodes(view.value).find(node=>node?.type==='button'&&node.props.className==='analysis-run').props.disabled,false);
      assert.equal(state.requests.length,2);assert.equal(state.analysisCalls,0,'Reading the profile must not submit an AI task');view.unmount();
    }
  });
  await check('unmount aborts the actual profile request without a late error or AI submission',async()=>{
    reset();let signal;state.provider=init=>new Promise((_resolve,reject)=>{signal=init.signal;signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
    const view=createRenderer(AnalysisPanel,props);await flush();assert.ok(signal);view.unmount();await flush();
    assert.equal(signal.aborted,true);assert.equal(state.requests.length,1);assert.equal(state.analysisCalls,0);
  });
  console.log('PASS connection recovery: synthetic HTTP only; no paid AI request or persistent user data accessed.');
}finally{globalThis.fetch=originalFetch;if(originalWindow===undefined)delete globalThis.window;else globalThis.window=originalWindow;delete globalThis.__connectionRecoveryTest;}
