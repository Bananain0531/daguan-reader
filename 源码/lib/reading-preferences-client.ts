import {applyReadingPreferenceChanges,defaultReadingPreferences,freshReadingPreferences,legacyReadingPreferences,validateReadingPreferencePatch,validateReadingPreferences,type ReadingPreferenceChanges,type ReadingPreferenceGroup,type ReadingPreferencePatch,type ReadingPreferencesSnapshot} from './reading-preferences-types';
import {activeLocalWorkspace,localGet,localMutate,subscribeLocalData} from './local-data/database';
export type ReadingPreferenceState=ReadingPreferencesSnapshot&{ready:boolean;error:string;saving:boolean;legacyAvailable:boolean};
const cachePrefix='transight-reading-preferences:v1:';
const initial:ReadingPreferenceState={preferences:defaultReadingPreferences,revision:0,legacyAdopted:false,ready:false,error:'',saving:false,legacyAvailable:false};
const controllers=new Map<string,ReadingPreferencesController>();
let activeOwner='',channel:BroadcastChannel|null=null,eventsStarted=false;
let tabId='';
function pendingKey(owner:string){if(!tabId){try{tabId=sessionStorage.getItem('transight-reading-preferences-tab')||crypto.randomUUID();sessionStorage.setItem('transight-reading-preferences-tab',tabId);}catch{tabId=crypto.randomUUID();}}return cachePrefix+'pending:'+tabId+':'+owner;}
const activeListeners=new Set<()=>void>();
function legacy(){try{return legacyReadingPreferences(JSON.parse(localStorage.getItem('leafread-preferences')||'null'));}catch{return null;}}
function snapshot(input:unknown):ReadingPreferencesSnapshot{
  const value=input as ReadingPreferencesSnapshot;
  if(!value||!Number.isSafeInteger(value.revision)||value.revision<0||typeof value.legacyAdopted!=='boolean')throw new Error('阅读设置响应无效，请重试。');
  return {preferences:validateReadingPreferences(value.preferences),revision:value.revision,legacyAdopted:value.legacyAdopted};
}
function cleanPending(input:unknown):ReadingPreferenceChanges{
  const result:ReadingPreferenceChanges={};if(!input||typeof input!=='object')return result;
  for(const [group,patch]of Object.entries(input)){try{const clean=validateReadingPreferencePatch({group,patch,expectedRevision:0});Object.assign(result,{[clean.group]:clean.patch});}catch{}}
  return result;
}
export class ReadingPreferencesController{
  private value:ReadingPreferenceState=initial;
  private base:ReadingPreferencesSnapshot={preferences:freshReadingPreferences(),revision:0,legacyAdopted:false};
  private pending:ReadingPreferenceChanges={};
  private listeners=new Set<()=>void>();
  private started=false;private loaded=false;private generation=0;private loading:Promise<void>|null=null;private flushing=false;private refreshRequested=false;
  private timer:ReturnType<typeof setTimeout>|undefined;private requests=new Set<AbortController>();private adopting=false;
  private save:Promise<void>|null=null;
  constructor(readonly owner:string){}
  getSnapshot=()=>this.value;
  getServerSnapshot=()=>initial;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private emit(patch:Partial<ReadingPreferenceState>={}){this.value={...this.value,...patch,preferences:applyReadingPreferenceChanges(this.base.preferences,this.pending),revision:this.base.revision,legacyAdopted:this.base.legacyAdopted,legacyAvailable:typeof window!=='undefined'&&!this.base.legacyAdopted&&!!legacy()};for(const listener of this.listeners)listener();}
  private cache(){if(typeof window==='undefined'||!this.owner)return;try{localStorage.setItem(cachePrefix+this.owner,JSON.stringify({version:1,...this.base}));const key=pendingKey(this.owner);if(Object.keys(this.pending).length)localStorage.setItem(key,JSON.stringify({pending:this.pending,adopting:this.adopting}));else localStorage.removeItem(key);}catch{/* Current session still retains changes when local storage is unavailable. */}}
  private async request(method:'GET'|'PATCH',body?:unknown):Promise<{response:{ok:boolean;status:number};payload:ReadingPreferencesSnapshot&{error?:string}}>{
    if(method==='GET'){const payload=await localGet<ReadingPreferencesSnapshot>(this.owner,'preferences:reading')||this.base;return {response:{ok:true,status:200},payload};}
    const patch=validateReadingPreferencePatch(body);let status=200;
    const payload=await localMutate<ReadingPreferencesSnapshot>(this.owner,'preferences:reading',saved=>{const old=saved?snapshot(saved):this.base;if(old.revision!==patch.expectedRevision){status=409;return old;}return {preferences:applyReadingPreferenceChanges(old.preferences,{[patch.group]:patch.patch}),revision:old.revision+1,legacyAdopted:old.legacyAdopted||patch.adoptLegacy};});
    return {response:{ok:status===200,status},payload:payload!};
  }
  start(){if(this.started)return;this.started=true;
    if(!this.owner){this.loaded=true;this.emit({ready:true});return;}
    try{const cached=JSON.parse(localStorage.getItem(cachePrefix+this.owner)||'null');if(cached?.version===1)this.base=snapshot(cached);const draft=JSON.parse(localStorage.getItem(pendingKey(this.owner))||'null');this.pending=cleanPending(draft?.pending);this.adopting=draft?.adopting===true;}catch{}
    this.emit();void this.load();
  }
  load=async()=>{
    if(!this.owner)return;if(this.flushing){this.refreshRequested=true;return;}if(this.loading)return this.loading;
    const generation=this.generation;
    const run=async()=>{try{const {response,payload}=await this.request('GET');if(generation!==this.generation||activeOwner!==this.owner)return;if(!response.ok)throw new Error(payload.error||'阅读设置暂时无法读取，请重试。');this.base=snapshot(payload);this.loaded=true;this.cache();this.emit({ready:true,error:'',saving:false});if(Object.keys(this.pending).length)this.schedule();}
      catch(error){if(generation!==this.generation)return;this.emit({error:error instanceof Error&&error.name!=='AbortError'?error.message:'阅读设置暂未同步，请重试。',saving:false});}
      finally{if(generation===this.generation)this.loading=null;}};
    this.loading=run();return this.loading;
  };
  update=<G extends ReadingPreferenceGroup>(group:G,patch:ReadingPreferencePatch<G>)=>{
    try{validateReadingPreferencePatch({group,patch,expectedRevision:this.base.revision});}catch{this.emit({error:'阅读设置无效。'});return;}
    Object.assign(this.pending,{[group]:{...this.pending[group],...patch}});this.cache();this.emit({error:'',saving:!!this.owner});
    if(!this.owner){this.base.preferences=applyReadingPreferenceChanges(this.base.preferences,this.pending);this.pending={};this.emit({ready:true,saving:false});return;}
    if(this.loaded)this.schedule();else void this.load();
  };
  private schedule(){clearTimeout(this.timer);this.timer=setTimeout(()=>{void this.flush();},350);}
  private flush():Promise<void>{
    if(this.save)return this.save;
    const operation=this.writePending();
    const tracked=operation.finally(()=>{if(this.save===tracked)this.save=null;});
    this.save=tracked;
    return tracked;
  }
  private async writePending(){
    if(!this.loaded||!this.owner||activeOwner!==this.owner)return;
    this.flushing=true;const generation=this.generation;let conflicts=0;this.emit({saving:true,error:''});
    try{while(Object.keys(this.pending).length&&generation===this.generation&&activeOwner===this.owner){
      const group=Object.keys(this.pending)[0] as ReadingPreferenceGroup,patch={...this.pending[group]},adoptLegacy=this.adopting;
      const {response,payload}=await this.request('PATCH',{group,patch,expectedRevision:this.base.revision,...(adoptLegacy?{adoptLegacy:true}:{})});
      if(generation!==this.generation||activeOwner!==this.owner)return;
      if(response.status===409){this.base=snapshot(payload);if(++conflicts>4)throw new Error('其他页面正在修改设置，请稍后重试。');continue;}
      if(!response.ok)throw new Error(payload.error||'阅读设置暂未同步，请重试。');
      this.base=snapshot(payload);this.adopting=false;conflicts=0;
      const remaining={...this.pending[group]} as Record<string,unknown>;for(const [key,value]of Object.entries(patch))if(remaining[key]===value)delete remaining[key];
      if(Object.keys(remaining).length)Object.assign(this.pending,{[group]:remaining});else delete this.pending[group];
      this.cache();this.emit({ready:true,error:'',saving:Object.keys(this.pending).length>0});announceSaved(this.owner,this.base.revision);
    }}catch(error){if(generation===this.generation){this.cache();this.emit({error:error instanceof Error&&error.name!=='AbortError'?error.message:'阅读设置暂未同步，请重试。',saving:false});}}
    finally{if(generation===this.generation){this.flushing=false;this.emit({saving:false});if(this.refreshRequested){this.refreshRequested=false;void this.load();}}}
  }
  async flushForExport(){
    if(activeOwner!==this.owner||!Object.keys(this.pending).length)return;
    clearTimeout(this.timer);
    if(!this.loaded)await this.load();
    await this.flush();
    if(Object.keys(this.pending).length)throw new Error(this.value.error||'阅读设置尚未保存，请完成保存后重试导出。');
  }
  retry=()=>{if(!this.loaded)void this.load();else void this.flush();};
  reset=(group:ReadingPreferenceGroup)=>{this.update(group,{...defaultReadingPreferences[group]});};
  adoptLegacy=()=>{const old=legacy();if(!old||this.base.legacyAdopted)return;this.adopting=true;for(const [group,patch]of Object.entries(old))this.update(group as ReadingPreferenceGroup,patch);};
  suspend(){++this.generation;clearTimeout(this.timer);for(const controller of this.requests)controller.abort();this.requests.clear();this.cache();this.started=false;this.loaded=false;this.loading=null;this.save=null;this.flushing=false;this.refreshRequested=false;this.pending={};this.base={preferences:freshReadingPreferences(),revision:0,legacyAdopted:false};this.emit({ready:false,error:'',saving:false});}
}
export async function flushReadingPreferences(owner:string){await controllers.get(owner)?.flushForExport();}
export function readingPreferencesController(owner?:string){const id=owner||activeLocalWorkspace();let controller=controllers.get(id);if(!controller){controller=new ReadingPreferencesController(id);controllers.set(id,controller);}return controller;}
function announceSaved(owner:string,revision:number){channel?.postMessage({owner,revision});}
function startEvents(){if(eventsStarted||typeof window==='undefined')return;eventsStarted=true;
  subscribeLocalData(event=>{if(event.workspace===activeOwner&&event.key==='preferences:reading')void controllers.get(activeOwner)?.load();});
  if(typeof BroadcastChannel!=='undefined'){channel=new BroadcastChannel('transight-reading-preferences');channel.onmessage=event=>{if(event.data?.owner===activeOwner)void controllers.get(activeOwner)?.load();};}
  window.addEventListener('storage',event=>{if(activeOwner&&event.key===cachePrefix+activeOwner)void controllers.get(activeOwner)?.load();});
  window.addEventListener('focus',()=>{if(activeOwner)void controllers.get(activeOwner)?.load();});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&activeOwner)void controllers.get(activeOwner)?.load();});
}
export function activateReadingOwner(owner?:string){const id=owner||activeLocalWorkspace();startEvents();if(id!==activeOwner){controllers.get(activeOwner)?.suspend();activeOwner=id;for(const listener of activeListeners)listener();}readingPreferencesController(id).start();}
export function clearReadingOwner(owner?:string){if(owner!==undefined&&owner!==activeOwner){controllers.get(owner)?.suspend();return;}controllers.get(activeOwner)?.suspend();activeOwner='';for(const listener of activeListeners)listener();}
export function subscribeReadingOwner(listener:()=>void){activeListeners.add(listener);return()=>{activeListeners.delete(listener);};}
export function activeReadingOwner(){return activeOwner;}
