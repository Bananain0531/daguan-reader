"use client";
import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {Globe,LoaderCircle,Plug,ShieldCheck} from 'lucide-react';
import {z} from 'zod';
import {Button} from './ui/button';
import {connectionInfoSchema,type ConnectionInfo} from '@/lib/analysis-types';
import {AI_SERVICE_PRESETS,getAIServicePreset} from '@/lib/ai-provider-presets';
import {readerJSON} from '@/lib/reader-json';
import {readerErrorMessage} from '@/lib/reader-error-message';
import {AI_CONNECTION_CHANGED,notifyAIConnectionRevision,watchAIConnectionRevision} from '@/lib/ai-connection-events';
import {connectionRequest} from '@/lib/local-assist/connection';
export {AI_CONNECTION_CHANGED};

type Props={ownerId?:string;onSaved?:(connection:ConnectionInfo)=>void;mode?:'reader'|'research'|'chinese'};
type Action='load'|'test'|'search'|'vision'|'save'|'restore'|'clear';
type Service=(typeof AI_SERVICE_PRESETS)[number]['id'];
type SearchProtocol=(typeof AI_SERVICE_PRESETS)[number]['searchProtocol'];
type Draft={service:Service;baseUrl:string;model:string;visionModel:string;apiKey:string;webSearch:boolean;searchProtocol:SearchProtocol};
type ProfileMap=Partial<Record<Service,ConnectionInfo>>;
// Keep one mutation lane per account across settings-sheet mounts. A clear-all
// waits for an older in-flight save and invalidates queued drafts from old sheets.
type MutationLane={pending:Promise<unknown>;generation:number};
const mutationLanes=new Map<string,MutationLane>();
const mutationLane=(owner:string)=>{
  let lane=mutationLanes.get(owner);
  if(!lane){lane={pending:Promise.resolve(),generation:0};mutationLanes.set(owner,lane);}
  return lane;
};
const capabilityCheckSchema=z.object({status:z.enum(['available','unavailable','disabled']),message:z.string(),sources:z.array(z.object({title:z.string(),url:z.string()})).optional()});
type CapabilityCheck=z.infer<typeof capabilityCheckSchema>;
const endpointHost=(value:string)=>{try{return new URL(value).host.toLowerCase();}catch{return value.trim().toLowerCase();}};
const canonicalEndpoint=(value:string)=>{
  try{
    const url=new URL(value.trim());
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port||value.includes('\\'))return '';
    let path=url.pathname.replace(/\/+$/,'');
    if(/\/(responses|messages)$/.test(path))return '';
    if(!path)path='/v1';
    if(!path.endsWith('/chat/completions'))path+='/chat/completions';
    url.pathname=path;return url.href;
  }catch{return '';}
};
const freshDraft=(service:Service):Draft=>{const preset=getAIServicePreset(service);return {service,baseUrl:preset.baseUrl,model:preset.models[0]||'',visionModel:'',apiKey:'',webSearch:false,searchProtocol:preset.searchProtocol};};
const profileDraft=(profile:ConnectionInfo):Draft=>({service:profile.service??'generic',baseUrl:profile.baseUrl||'',model:profile.model,visionModel:profile.visionModel||'',apiKey:'',webSearch:profile.webSearch??false,searchProtocol:profile.searchProtocol??'none'});
const fingerprint=(draft:Draft)=>JSON.stringify({...draft,baseUrl:canonicalEndpoint(draft.baseUrl)||draft.baseUrl.trim(),model:draft.model.trim(),apiKey:undefined});
const profileMap=(items:unknown):ProfileMap=>{
  const result:ProfileMap={};
  if(Array.isArray(items))for(const item of items){const parsed=connectionInfoSchema.safeParse(item);if(parsed.success&&parsed.data.source==='custom')result[parsed.data.service??'generic']=parsed.data;}
  return result;
};
const reusableKey=(draft:Draft,profile?:ConnectionInfo)=>!!profile?.hasKey&&canonicalEndpoint(profile.baseUrl||'')===canonicalEndpoint(draft.baseUrl);
const validDraft=(draft:Draft,profile?:ConnectionInfo)=>!!canonicalEndpoint(draft.baseUrl)&&/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,119}$/.test(draft.model.trim())&&
  (!draft.visionModel.trim()||/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,119}$/.test(draft.visionModel.trim()))&&
  (!draft.webSearch||draft.searchProtocol!=='none')&&(draft.apiKey.trim()?/^[\x21-\x7e]{1,4096}$/.test(draft.apiKey.trim()):reusableKey(draft,profile));
const requestDraft=(draft:Draft)=>({source:'custom' as const,baseUrl:draft.baseUrl.trim(),model:draft.model.trim(),visionModel:draft.visionModel.trim(),service:draft.service,webSearch:draft.webSearch,searchProtocol:draft.searchProtocol,...(draft.apiKey.trim()?{apiKey:draft.apiKey.trim()}: {})});

export default function AIConnectionSettings({ownerId,onSaved,mode='reader'}:Props){
  const research=mode==='research',chinese=mode==='chinese';
  const native = typeof document !== 'undefined' && document.documentElement.classList.contains('transight-native');
  const id=useId(),[connection,setConnection]=useState<ConnectionInfo|null>(null),[profiles,setProfiles]=useState<ProfileMap>({});
  const [source,setSource]=useState<'platform'|'custom'>('platform'),[draft,setDraft]=useState<Draft>(()=>freshDraft('generic'));
  const [connectionCheck,setConnectionCheck]=useState<CapabilityCheck|null>(null),[searchCheck,setSearchCheck]=useState<CapabilityCheck|null>(null);
  const [visionCheck,setVisionCheck]=useState<CapabilityCheck|null>(null);
  const [loadAttempt,setLoadAttempt]=useState(0),[busy,setBusy]=useState<Action|null>('load'),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [autoStatus,setAutoStatus]=useState<{service:Service;state:'saving'|'saved'|'failed'}|null>(null),[confirmClear,setConfirmClear]=useState(false);
  const controller=useRef<AbortController|null>(null),mounted=useRef(false),ownerRef=useRef(ownerId),epoch=useRef(0),saveGeneration=useRef(0);
  const loadedGeneration=useRef(-1),loadedOwner=useRef<string|null>(null),profilesRef=useRef<ProfileMap>({}),drafts=useRef<Partial<Record<Service,Draft>>>({}),draftRef=useRef(draft),sourceRef=useRef(source);
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null),persistRef=useRef<(value:Draft)=>Promise<void>>(async()=>{});
  useLayoutEffect(()=>{ownerRef.current=ownerId;},[ownerId]);
  const account=ownerId??'';
  const update=()=>{setError('');setMessage('');setConfirmClear(false);setConnectionCheck(null);setSearchCheck(null);setVisionCheck(null);};
  const selectDraft=useCallback((value:Draft)=>{draftRef.current=value;drafts.current[value.service]=value;setDraft(value);},[]);
  const updateProfiles=useCallback((value:ProfileMap)=>{profilesRef.current=value;setProfiles(value);},[]);
  const setSourceValue=(value:'platform'|'custom')=>{sourceRef.current=value;setSource(value);};
  const rememberProfile=useCallback((info:ConnectionInfo,snapshot?:Draft)=>{
    if(info.source!=='custom')return;
    const service=info.service??'generic';
    updateProfiles({...profilesRef.current,[service]:info});
    const current=drafts.current[service];
    if(snapshot&&current&&fingerprint(current)===fingerprint(snapshot)&&current.apiKey===snapshot.apiKey){
      const clean={...current,apiKey:''};drafts.current[service]=clean;
      if(draftRef.current.service===service)selectDraft(clean);
    }
  },[selectDraft,updateProfiles]);
  const announce=(info:ConnectionInfo)=>{onSaved?.(info);window.dispatchEvent(new CustomEvent(AI_CONNECTION_CHANGED,{detail:info}));notifyAIConnectionRevision(ownerId,info.revision);};
  const enqueue=<T,>(action:()=>Promise<T>):Promise<T>=>{const lane=mutationLane(account),next=lane.pending.catch(()=>{}).then(action);lane.pending=next.catch(()=>{});return next;};
  const cancelTimer=()=>{if(timer.current){clearTimeout(timer.current);timer.current=null;}};
  const safeMessage=(problem:unknown,snapshot:Draft)=>{const text=readerErrorMessage(problem,'操作未完成，请重试。');return snapshot.apiKey?text.split(snapshot.apiKey).join('[已隐藏]'):text;};
  const persist=async(snapshot:Draft)=>{
    const activeEpoch=epoch.current,activeOwner=account,generation=saveGeneration.current,lane=mutationLane(account),sharedGeneration=loadedGeneration.current;
    if(loadedOwner.current!==activeOwner||lane.generation!==sharedGeneration||!validDraft(snapshot,profilesRef.current[snapshot.service]))return;
    await enqueue(async()=>{
      if(epoch.current!==activeEpoch||ownerRef.current!==ownerId||saveGeneration.current!==generation||lane.generation!==sharedGeneration)return;
      const saved=profilesRef.current[snapshot.service];
      if(!snapshot.apiKey&&saved&&fingerprint(snapshot)===fingerprint(profileDraft(saved)))return;
      if(mounted.current)setAutoStatus({service:snapshot.service,state:'saving'});
      try{
        const response=await connectionRequest('/api/analysis/provider',{method:'PATCH',headers:{'Content-Type':'application/json',...(ownerId?{'X-Reading-Owner':ownerId}:{})},body:JSON.stringify(requestDraft(snapshot))});
        const data=await readerJSON(response,'配置暂未自动保存，请点击“保存并使用”重试。');
        if(epoch.current!==activeEpoch||ownerRef.current!==ownerId||saveGeneration.current!==generation||lane.generation!==sharedGeneration)return;
        const info=connectionInfoSchema.parse(data.profile);
        if(mounted.current){rememberProfile(info,snapshot);setAutoStatus({service:snapshot.service,state:'saved'});}
      }catch{
        if(mounted.current&&epoch.current===activeEpoch&&ownerRef.current===ownerId&&saveGeneration.current===generation&&lane.generation===sharedGeneration)setAutoStatus({service:snapshot.service,state:'failed'});
      }
    });
  };
  useEffect(()=>{persistRef.current=persist;});
  useEffect(()=>{
    mounted.current=true;epoch.current++;saveGeneration.current++;
    loadedOwner.current=null;loadedGeneration.current=-1;profilesRef.current={};drafts.current={};draftRef.current=freshDraft('generic');sourceRef.current='platform';
    const abort=new AbortController();controller.current=abort;
    queueMicrotask(()=>{if(!abort.signal.aborted){setConnection(null);setProfiles({});setDraft(draftRef.current);setSource('platform');setBusy('load');setError('');setMessage('');setAutoStatus(null);setConfirmClear(false);setConnectionCheck(null);setSearchCheck(null);setVisionCheck(null);}});
    const lane=mutationLane(account),loadGeneration=lane.generation;
    void connectionRequest('/api/analysis/provider',{signal:abort.signal,cache:'no-store',headers:ownerId?{'X-Reading-Owner':ownerId}:{}}).then(response=>readerJSON(response,'AI 接口设置暂时无法读取，请重试。')).then(data=>{
      if(abort.signal.aborted||ownerRef.current!==ownerId)return;
      if(lane.generation!==loadGeneration)throw new Error('配置已更新，请重新读取设置。');
      const info=connectionInfoSchema.parse(data.connection),saved=profileMap(data.profiles);
      if(info.source==='custom'&&!saved[info.service??'generic'])saved[info.service??'generic']=info;
      updateProfiles(saved);
      for(const [key,profile] of Object.entries(saved))drafts.current[key as Service]=profileDraft(profile);
      const selected=info.source==='custom'?info.service??'generic':Object.keys(saved)[0] as Service|undefined;
      selectDraft(selected?drafts.current[selected]!:freshDraft('generic'));
      setConnection(info);sourceRef.current=info.source??'platform';setSource(sourceRef.current);loadedOwner.current=account;loadedGeneration.current=loadGeneration;setError('');
    }).catch(problem=>{if(!abort.signal.aborted&&ownerRef.current===ownerId)setError(readerErrorMessage(problem,'AI 接口设置暂时无法读取，请重试。'));}).finally(()=>{if(!abort.signal.aborted&&ownerRef.current===ownerId){setBusy(null);controller.current=null;}});
    return()=>{
      if(timer.current){clearTimeout(timer.current);timer.current=null;}
      // A closing settings sheet flushes a valid draft. The account header keeps
      // a queued request from ever saving an old account's key into a new account.
      if(sourceRef.current==='custom'&&ownerId&&ownerRef.current===ownerId)void persistRef.current(draftRef.current);
      mounted.current=false;abort.abort();controller.current?.abort();drafts.current={};draftRef.current=freshDraft('generic');
    };
  },[account,ownerId,loadAttempt,selectDraft,updateProfiles]);
  useEffect(()=>{
    if(busy||source!=='custom'||loadedOwner.current!==account)return;
    const current=draftRef.current,saved=profilesRef.current[current.service];
    if(!validDraft(current,saved)||(!current.apiKey&&saved&&fingerprint(current)===fingerprint(profileDraft(saved))))return;
    timer.current=setTimeout(()=>{timer.current=null;void persistRef.current(current);},900);
    return()=>{if(timer.current){clearTimeout(timer.current);timer.current=null;}};
  },[draft,source,busy,account]);
  useEffect(()=>watchAIConnectionRevision(ownerId,()=>{
    saveGeneration.current++;mutationLane(account).generation++;cancelTimer();controller.current?.abort();loadedOwner.current=null;drafts.current={};draftRef.current=freshDraft('generic');updateProfiles({});setDraft(draftRef.current);setConnection(null);setBusy(null);setAutoStatus(null);setMessage('');setConnectionCheck(null);setSearchCheck(null);setVisionCheck(null);setError('AI 接口已在其他标签页更新，请重新读取设置。');
  }),[account,ownerId,updateProfiles]);
  const edit=(change:Partial<Draft>)=>{selectDraft({...draftRef.current,...change});update();setAutoStatus(null);};
  const chooseService=(next:Service)=>{
    cancelTimer();void persistRef.current(draftRef.current);
    selectDraft(drafts.current[next]||(profilesRef.current[next]?profileDraft(profilesRef.current[next]!):freshDraft(next)));
    update();setAutoStatus(null);
  };
  async function run(action:Exclude<Action,'load'>){
    if(busy||loadedOwner.current!==account)return;
    if(action==='search'&&research)return;
    const snapshot={...draftRef.current},activeEpoch=epoch.current;
    if(action!=='restore'&&action!=='clear'&&source==='custom'&&!validDraft(snapshot,profilesRef.current[snapshot.service])){setError('请填写有效的接口地址、模型名称和 API 密钥；已保存的同一接口可留空使用原密钥。');setMessage('');return;}
    if(action==='search'&&(!snapshot.webSearch||snapshot.searchProtocol==='none')){setSearchCheck({status:'disabled',message:'请先选择联网方式并开启联网搜索。'});return;}
    if(action==='vision'&&source==='custom'&&!snapshot.visionModel.trim()){setVisionCheck({status:'disabled',message:'请先填写图像理解模型。'});return;}
    cancelTimer();
    const lane=mutationLane(account);
    if(action==='clear'){saveGeneration.current++;lane.generation++;}
    const sharedGeneration=lane.generation;
    const abort=new AbortController();controller.current=abort;setBusy(action);setError('');setMessage('');setConfirmClear(false);
    if(action==='test')setConnectionCheck(null);if(action==='search')setSearchCheck(null);if(action==='vision')setVisionCheck(null);
    try{
      const testing=action==='test'||action==='search'||action==='vision',request=source==='custom'?requestDraft(snapshot):{source:'platform'};
      const data=await enqueue(async()=>{
        if(ownerRef.current!==ownerId||epoch.current!==activeEpoch)throw new Error('账号已切换，请重新读取设置。');
        if(lane.generation!==sharedGeneration)throw new Error('配置已更新，请重新读取设置。');
        const response=await connectionRequest(`/api/analysis/provider${action==='clear'?'?scope=all':''}`,{method:testing?'POST':action==='restore'||action==='clear'?'DELETE':'PUT',headers:{'Content-Type':'application/json',...(ownerId?{'X-Reading-Owner':ownerId}:{})},...(action==='restore'||action==='clear'?{}:{body:JSON.stringify(testing?{...request,test:action==='vision'?'vision':action==='search'?'search':'connection'}:request)}),signal:abort.signal});
        return readerJSON(response,action==='search'?'联网检测失败，请检查服务权限与模型。':action==='test'?'连接测试失败，请检查接口设置。':'AI 接口设置暂时无法保存，请重试。');
      });
      if(!mounted.current||abort.signal.aborted||ownerRef.current!==ownerId||epoch.current!==activeEpoch||lane.generation!==sharedGeneration)return;
      if(action==='test'){
        if(data.connected!==true)throw new Error('连接测试未完成，请检查接口设置。');
        setConnectionCheck({status:'available',message:'连接成功'});setMessage('连接成功，可以保存并使用。');
      }else if(action==='vision'){
        const parsed=capabilityCheckSchema.safeParse(data.vision);
        if(!parsed.success)throw new Error('图像理解检测未完成，请重试。');
        setVisionCheck(parsed.data);
      }else if(action==='search'){
        const parsed=capabilityCheckSchema.safeParse(data.search);
        if(!parsed.success)throw new Error('联网检测未完成，请重试。');
        const check=parsed.data,sources=(check.sources||[]).filter(item=>/^https:\/\//i.test(item.url)).slice(0,3);
        setSearchCheck({status:check.status,message:snapshot.apiKey?check.message.split(snapshot.apiKey).join('[已隐藏]'):check.message,sources});
      }else{
        const info=connectionInfoSchema.parse(data.connection);loadedGeneration.current=sharedGeneration;setConnection(info);
        if(action==='clear'){loadedGeneration.current=sharedGeneration;drafts.current={};updateProfiles({});selectDraft(freshDraft('generic'));setSourceValue('platform');setAutoStatus(null);setConnectionCheck(null);setSearchCheck(null);setVisionCheck(null);}
        else if(action==='restore')setSourceValue('platform');
        else rememberProfile(info,snapshot);
        announce(info);
        setMessage(action==='clear'?'本账号的自定义配置已全部清空，已使用平台默认接口。':action==='restore'?'已使用平台默认接口，已保存的服务商配置仍保留。':'已保存并启用，后续查询将使用此接口。');
      }
    }catch(problem){if(mounted.current&&!abort.signal.aborted&&ownerRef.current===ownerId&&epoch.current===activeEpoch){
      if(action==='clear'&&lane.generation===sharedGeneration){loadedOwner.current=null;setConnection(null);}
      const safe=safeMessage(problem,snapshot);setError(safe);if(action==='test')setConnectionCheck({status:'unavailable',message:'连接失败'});if(action==='search')setSearchCheck({status:'unavailable',message:safe});if(action==='vision')setVisionCheck({status:'unavailable',message:safe});
    }}finally{if(mounted.current&&!abort.signal.aborted&&ownerRef.current===ownerId&&epoch.current===activeEpoch){setBusy(null);controller.current=null;}}
  }
  const {service,baseUrl,model,visionModel,apiKey,webSearch,searchProtocol}=draft,preset=getAIServicePreset(service),saved=profiles[service];
  const savedEndpoint=reusableKey(draft,saved),searchSupported=searchProtocol!=='none',profileCount=Object.keys(profiles).length;
  const platformReady=Boolean(connection&&(connection.platformConfigured??(connection.source!=='custom'&&connection.configured)));
  const visionConfigured=source==='platform'?platformReady:!!visionModel.trim();
  return <section className="ai-connection-settings" aria-label="AI 接口设置" aria-busy={!!busy} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null)&&source==='custom'){cancelTimer();void persistRef.current(draftRef.current);}}}>
    <div className="ai-connection-title"><h3><Plug size={16}/>AI 接口</h3>{connection&&<span>{connection.source==='custom'?'正在使用自定义接口':'正在使用平台默认'}</span>}</div>
    <div className="ai-provider-choices" role="group" aria-label="选择 AI 接口">
      <button type="button" className={`setting-choice ${source==='platform'?'active':''}`} aria-pressed={source==='platform'} disabled={!!busy} onClick={()=>{cancelTimer();void persistRef.current(draftRef.current);setSourceValue('platform');update();}}>平台默认</button>
      <button type="button" className={`setting-choice ${source==='custom'?'active':''}`} aria-pressed={source==='custom'} disabled={!!busy} onClick={()=>{setSourceValue('custom');update();}}>自定义接口</button>
    </div>
    {busy==='load'?<p className="ai-connection-note" role="status"><LoaderCircle size={14} className="animate-spin"/>正在读取接口设置…</p>:source==='custom'?<div className="ai-connection-fields">
      <div className="ai-connection-field"><label htmlFor={`${id}-service`}>服务商</label><select id={`${id}-service`} value={service} disabled={!!busy} onChange={event=>chooseService(event.target.value as Service)}>{AI_SERVICE_PRESETS.map(item=><option value={item.id} key={item.id}>{item.label}{profiles[item.id]?'（已保存）':''}</option>)}</select></div>
      <p className="ai-profile-save-state" role="status">{autoStatus?.service===service&&autoStatus.state==='saving'?'正在保存本账号的配置…':autoStatus?.service===service&&autoStatus.state==='failed'?'配置暂未自动保存，请点击“保存并使用”重试。':saved?'此服务商配置已按账号保存，可随时切换。':'填写完整后自动保存到当前账号；点击“保存并使用”启用。'}</p>
      <p className="ai-connection-note">{service==='generic'?((research||chinese)?'填写服务商提供的 OpenAI 兼容地址和模型名称。':'支持可输出 JSON 的 OpenAI 兼容接口；中转站的联网能力取决于其实际支持的协议。'):'官方接口已预填，请选择你的账号可用的模型，也可以填写其他模型名称。'}</p>
      <label htmlFor={`${id}-url`}>接口地址<input id={`${id}-url`} type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://api.example.com/v1" maxLength={2000} value={baseUrl} readOnly={service!=='generic'&&service!=='qwen'} disabled={!!busy} onChange={event=>edit({baseUrl:event.target.value,...(endpointHost(baseUrl)!==endpointHost(event.target.value)?{apiKey:''}:{})})}/></label>
      {service==='qwen'&&<p className="ai-connection-note">支持百炼官方通用地址或控制台提供的业务空间兼容地址；地域须与 API 密钥一致。</p>}
      <label htmlFor={`${id}-model`}>模型名称<input id={`${id}-model`} type="text" list={`${id}-models`} autoComplete="off" spellCheck={false} placeholder="填写服务商提供的模型名称" maxLength={120} value={model} disabled={!!busy} onChange={event=>edit({model:event.target.value})}/></label><datalist id={`${id}-models`}>{preset.models.map(name=><option key={name} value={name}/>)}</datalist>
      {!chinese&&<><label htmlFor={`${id}-vision-model`}>图像理解模型<input id={`${id}-vision-model`} type="text" list={`${id}-vision-models`} autoComplete="off" spellCheck={false} placeholder="可选，填写支持图片输入的模型" maxLength={120} value={visionModel} disabled={!!busy} onChange={event=>edit({visionModel:event.target.value})}/></label><datalist id={`${id}-vision-models`}>{(preset.visionModels||[]).map(name=><option key={name} value={name}/>)}</datalist></>}
      {!chinese&&<><p className="ai-connection-note">{research?'用于图片与图表解读。填写支持图片输入的模型，留空则不启用此功能。':'用于科研图片与图表解读，共用此服务商的地址和密钥。可与文字模型相同；留空关闭。图片输入与联网搜索分别检测。'}</p></>}
      <label htmlFor={`${id}-key`}>API 密钥<input id={`${id}-key`} type="password" autoComplete="new-password" spellCheck={false} placeholder={savedEndpoint?'已保存 · 留空继续使用':'填写你的 API 密钥'} maxLength={4096} value={apiKey} disabled={!!busy} onChange={event=>edit({apiKey:event.target.value})}/></label>
      {savedEndpoint&&<p className="ai-key-saved"><ShieldCheck size={14}/>密钥已加密保存在账户服务，页面不会读回明文。</p>}
      {mode==='reader'&&<fieldset className="ai-search-settings">
        <legend><Globe size={14}/>联网搜索</legend>
        {service==='generic'&&<div className="ai-connection-field"><label htmlFor={`${id}-protocol`}>联网协议</label><select id={`${id}-protocol`} value={searchProtocol} disabled={!!busy} onChange={event=>{const value=event.target.value as SearchProtocol;edit({searchProtocol:value,...(value==='none'?{webSearch:false}:{})});}}><option value="none">暂不配置</option>{AI_SERVICE_PRESETS.filter(item=>item.searchProtocol!=='none').map(item=><option key={item.id} value={item.searchProtocol}>{item.label}联网协议</option>)}</select></div>}
        <label className="ai-search-toggle" htmlFor={`${id}-web-search`}><input id={`${id}-web-search`} type="checkbox" checked={webSearch} disabled={!!busy||!searchSupported} onChange={event=>edit({webSearch:event.target.checked})}/>需要资料时允许联网搜索</label>
        <p className="ai-connection-note">{service==='generic'?'请按中转站提供的文档选择协议；仅提供同名模型不代表支持联网。':preset.searchNote}</p>
        <p className="ai-connection-note">词句查询使用附近原文。联网不可用时使用正文分析，不会改用平台密钥。</p>
      </fieldset>}
      <p className="ai-connection-note">接口配置和加密密钥保存在账户服务，调用时由服务端使用，不随本机资料包导出。可在下方清空本账号已保存的配置与密钥。</p>
      <p className="ai-connection-note">{(research||chinese)?'分析内容将发送至所选服务商，调用使用该服务商账号的额度。':'查询内容与必要原文将发送到所选服务商。模型、搜索与连接测试均使用你的账号额度。'}</p>
    </div>:(native||research||chinese)?(connection&&!platformReady&&<p className="ai-connection-note">平台服务暂不可用，请稍后重试或使用自定义接口。</p>):<div className="ai-platform-info"><p className="ai-connection-note">使用平台提供的 AI 服务，已保存的服务商配置会保留。{connection&&!platformReady&&'当前平台接口暂不可用，可以设置自己的接口。'}</p><p className="ai-connection-note">科研图片与图表由 <strong>deepseek-flash</strong> 解读，无需填写个人密钥。文字模型选择不影响此图像模型。</p><p className="ai-connection-note">图像解读与检测使用平台额度，受站点使用限制；文字识别（OCR）仍在浏览器本机完成。</p></div>}
    {busy!=='load'&&connection&&<div className="ai-capability-checks" aria-label="接口能力检测结果" aria-live="polite">
      <p data-state={connectionCheck?.status||'untested'}><span>模型连接</span><strong>{busy==='test'?'检测中…':connectionCheck?.status==='available'?'连接成功':connectionCheck?.status==='unavailable'?'连接失败':'未检测'}</strong></p>
      {mode==='reader'&&source==='custom'&&<p data-state={searchCheck?.status||'untested'}><span>联网搜索</span><strong>{busy==='search'?'检测中…':!webSearch?'未开启':searchCheck?.status==='available'?'可用':searchCheck?.status==='unavailable'?'不可用':searchCheck?.status==='disabled'?'未开启':'待检测'}</strong></p>}
      {!chinese&&<><p data-state={visionCheck?.status||'untested'}><span>图像理解</span><strong>{busy==='vision'?'检测中…':!visionConfigured?'未配置':visionCheck?.status==='available'?'可用':visionCheck?.status==='unavailable'?'不可用':'待检测'}</strong></p></>}
      {!chinese&&visionCheck&&<div className="ai-search-check-message"><p>{visionCheck.message}</p></div>}
      {mode==='reader'&&source==='custom'&&searchCheck&&<div className="ai-search-check-message"><p>{searchCheck.message}</p>{!!searchCheck.sources?.length&&<ul>{searchCheck.sources.map(item=><li key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.title||'查看检测来源'}</a></li>)}</ul>}</div>}
    </div>}
    {error&&<p className="analysis-error" role="alert">{error}</p>}
    {!connection&&!busy&&<Button type="button" variant="outline" size="sm" onClick={()=>{setBusy('load');setError('');setLoadAttempt(value=>value+1);}}>重新读取接口设置</Button>}
    {message&&<p className="ai-connection-success" role="status">{message}</p>}
    <div className={`ai-connection-actions ${source==='custom'?'ai-connection-actions-custom':'ai-connection-actions-platform'}`}>
      <Button type="button" variant="outline" size="sm" disabled={!!busy||!connection} onClick={()=>void run('test')}>{busy==='test'?<><LoaderCircle size={14} className="animate-spin"/>测试中…</>:'测试连接'}</Button>
      {mode==='reader'&&source==='custom'&&<Button type="button" variant="outline" size="sm" disabled={!!busy||!connection||!webSearch||!searchSupported} onClick={()=>void run('search')}>{busy==='search'?<><LoaderCircle size={14} className="animate-spin"/>检测中…</>:'检测联网'}</Button>}
      {!chinese&&<><Button type="button" variant="outline" size="sm" className="ai-vision-test" disabled={!!busy||!connection||!visionConfigured} onClick={()=>void run('vision')}>{busy==='vision'?<><LoaderCircle size={14} className="animate-spin"/>检测中…</>:'检测图像理解'}</Button></>}
      <Button type="button" size="sm" className="ai-connection-save" disabled={!!busy||!connection} onClick={()=>void run(source==='platform'?'restore':'save')}>{busy==='save'||busy==='restore'?'保存中…':source==='platform'?'使用平台默认':'保存并使用'}</Button>
    </div>
    {(profileCount>0||connection?.source==='custom')&&<div className="ai-profile-clear">
      {confirmClear?<div className="ai-profile-clear-confirm" role="group" aria-label="确认清空接口配置"><p>清空本账号全部服务商的配置和密钥，并改用平台默认接口？</p><div><Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={()=>setConfirmClear(false)}>取消</Button><Button type="button" variant="destructive" size="sm" disabled={!!busy} onClick={()=>void run('clear')}>确认清空全部</Button></div></div>:<Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={()=>setConfirmClear(true)}>清空本账号全部配置</Button>}
    </div>}
  </section>;
}


