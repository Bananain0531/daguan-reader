'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {KeyRound,LoaderCircle,RefreshCw,Trash2,X} from 'lucide-react';
import {Button} from './ui/button';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from './ui/sheet';
import {ModelMark} from './model-mark';
import {ProviderDeck,type ProviderDeckItem} from './ai-provider-deck';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from './ui/select';
import {AI_CONNECTION_CHANGED,notifyAIConnectionRevision,notifyProviderKeyChanged} from '@/lib/ai-connection-events';
import {testDeepSeekConnection} from '@/lib/deepseek-client';
import {localConnectionInfo,localProviderConfig,clearAgentStatus} from '@/lib/local-assist/connection';
import {providerError} from '@/lib/local-assist/provider';
import {connectionPresets,connectionSchema,activeConnection,savedConnection,saveConnection,isAgentConnection,rememberAgentModels,getReasoningOptions,type AIConnection} from '@/lib/local-assist/connections';
import {providerKeyStatus,providerKeySave,providerKeyRemove,supportsProviderKeyStorage,supportsAgentConnections,providerAgentStatus,providerAgentLogin,providerAgentLogout,providerAgentOpenUrl,cancelProviderRequest,type AgentStatus} from '../native-app/src/provider-ipc';
import './reading-settings.css';
import './ai-connection-settings.css';

export default function AIConnectionSettings({ownerId,open,onOpenChange}:{ownerId:string;open:boolean;onOpenChange:(open:boolean)=>void}) {
  const trigger=useRef<HTMLElement|null>(null);
  return <Sheet open={open} onOpenChange={onOpenChange}><SheetContent className="reading-settings-sheet ai-connection-sheet" showCloseButton={false}
    onOpenAutoFocus={()=>{trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;}}
    onCloseAutoFocus={event=>{if(trigger.current?.isConnected){event.preventDefault();trigger.current.focus({preventScroll:true});}}}
    onEscapeKeyDown={event=>event.stopPropagation()}>
    <SheetHeader><div className="reading-settings-title-row"><SheetTitle>AI 设置</SheetTitle><button type="button" className="reading-settings-close" aria-label="关闭 AI 设置" onClick={()=>onOpenChange(false)}><X size={18}/></button></div><SheetDescription className="sr-only">管理 AI 连接与全局翻译模型。</SheetDescription></SheetHeader>
    <ConnectionForm key={ownerId} owner={ownerId}/>
  </SheetContent></Sheet>;
}

function ConnectionForm({owner}:{owner:string}) {
  const keyStorage=supportsProviderKeyStorage();
  const [connection,setConnection]=useState<AIConnection>(()=>activeConnection('translation'));
  const [status,setStatus]=useState<AgentStatus|null>(null),[configured,setConfigured]=useState(false);
  const [key,setKey]=useState(''),[busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState(''),[dirty,setDirty]=useState(false);
  const [link,setLink]=useState<{url:string;code:string|null}|null>(null);
  const [known,setKnown]=useState<Record<string,boolean>>({});
  const drafts=useRef<Record<string,{connection:AIConnection;key:string;dirty:boolean}>>({});
  const lastApi=useRef(isAgentConnection(connection)?'deepseek':connection.id);
  const generation=useRef(0),loginId=useRef<string|null>(null),test=useRef<AbortController|null>(null);
  const agent=isAgentConnection(connection);
  const available=agent?supportsAgentConnections(connection.kind):keyStorage;
  const locked=!!busy&&busy!=='status';
  const chosen=activeConnection('translation');
  const selected=chosen.id===connection.id;
  const apiPresets=connectionPresets.filter(item=>!isAgentConnection(item));
  const apiId=!agent?connection.id:lastApi.current;

  useEffect(()=>{
    let cancelled=false;
    void (async()=>{
      const next:Record<string,boolean>={};
      await Promise.all(['codex','kimi','deepseek','doubao'].map(async id=>{
        try {
          if(id==='codex'||id==='kimi') {
            if(!supportsAgentConnections(id))return;
            const res=await providerAgentStatus(id,'default');
            rememberAgentModels(id,res.models);
            next[id]=res.authenticated;
          } else {
            if(!keyStorage)return;
            next[id]=await providerKeyStatus(id);
          }
        } catch {}
      }));
      if(!cancelled)setKnown(current=>({...next,...current}));
    })();
    return()=>{cancelled=true;};
  },[keyStorage]);

  async function load(c:AIConnection) {
    const ticket=++generation.current;setStatus(null);setConfigured(false);setBusy('status');
    try {
      if(isAgentConnection(c)?!supportsAgentConnections(c.kind):!keyStorage)return;
      if(isAgentConnection(c)) {
        const result=await providerAgentStatus(c.kind,c.model);
        if(ticket!==generation.current)return;
        rememberAgentModels(c.kind,result.models);setStatus(result);setConfigured(result.authenticated);
        setKnown(current=>({...current,[c.id]:result.authenticated}));
      } else {
        const found=await providerKeyStatus(c.id);
        if(ticket!==generation.current)return;
        setConfigured(found);setKnown(current=>({...current,[c.id]:found}));
      }
    } catch(problem) {if(ticket===generation.current)setError(providerError(problem).message);}
    finally {if(ticket===generation.current)setBusy('');}
  }
  useEffect(()=>{
    void load(connection);
    return()=>{generation.current++;const pending=loginId.current;loginId.current=null;if(pending)void cancelProviderRequest(pending);test.current?.abort();};
  },[connection.id]);

  function edit(next:Partial<AIConnection>) {setConnection(current=>({...current,...next}));setDirty(true);setNotice('');setError('');}
  function select(id:string) {
    if(id===connection.id||locked)return;
    drafts.current[connection.id]={connection,key,dirty};
    const draft=drafts.current[id],next=draft?.connection??savedConnection(id,'translation');
    if(!isAgentConnection(next))lastApi.current=id;
    setConnection(next);setConfigured(false);setStatus(null);setKey(draft?.key??'');setLink(null);setError('');setNotice('');setDirty(draft?.dirty??false);
  }
  async function announce() {
    clearAgentStatus();const detail=await localConnectionInfo(owner,undefined,'translation');
    window.dispatchEvent(new CustomEvent(AI_CONNECTION_CHANGED,{detail}));notifyAIConnectionRevision(owner,detail.revision);
  }
  async function save(event:FormEvent) {
    event.preventDefault();setBusy('save');setError('');setNotice('');
    try {
      if(!available)throw new Error('此环境暂不支持该连接，请使用 Windows 版。');
      if(connection.kind==='openai') {
        const url=new URL(connection.endpoint);
        if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new Error('请填写不含参数或密钥的 HTTPS 地址。');
        if(!connection.model||connection.model==='your-model-id')throw new Error('请填写翻译模型 ID。');
      }
      let next=connection;
      if(agent) {
        if(!status?.authenticated)throw new Error('请先登录。');
        const model=connection.model==='default'?status.models[0]:status.models.find(item=>item.id===connection.model);
        if(!model)throw new Error('当前模型不可用，请刷新后重新选择。');
        next={...connection,model:model.id,vision:model.vision};
      }
      if(!getReasoningOptions(next).some(option=>option.value===next.reasoningEffort))next={...next,reasoningEffort:'default'};
      const validated=connectionSchema.safeParse(next);
      if(!validated.success)throw new Error(validated.error.issues.some(issue=>issue.path[0]==='model')?'模型 ID 格式不正确，请选择可用模型或重新填写。':'连接设置格式不正确，请检查服务商、接口地址与推理强度。');
      next=validated.data;
      if(key.trim()) {await providerKeySave(key.trim(),connection.id);setConfigured(true);setKnown(current=>({...current,[connection.id]:true}));notifyProviderKeyChanged();}
      setKey('');saveConnection(next,'translation');setConnection(next);setDirty(false);drafts.current[next.id]={connection:next,key:'',dirty:false};await announce();setNotice('翻译设置已保存。');
    } catch(problem) {setError(problem instanceof Error?problem.message:providerError(problem).message);}
    finally {setBusy('');}
  }
  async function remove() {
    setBusy('remove');setError('');setNotice('');
    try {
      if(agent)await providerAgentLogout(connection.kind);else await providerKeyRemove(connection.id);
      setConfigured(false);setKnown(current=>({...current,[connection.id]:false}));setStatus(current=>current?{...current,authenticated:false,models:[]}:current);setKey('');if(drafts.current[connection.id])drafts.current[connection.id].key='';clearAgentStatus();notifyProviderKeyChanged();await announce();setNotice(agent?'已退出登录。':'已移除 Key。');
    } catch(problem) {setError(providerError(problem).message);}
    finally {setBusy('');}
  }
  function login() {
    setError('');setNotice('');setLink(null);setBusy('login');const id=crypto.randomUUID();loginId.current=id;
    const finish=async(code:string|null)=>{
      if(loginId.current!==id)return;
      loginId.current=null;setLink(null);setBusy('');
      if(code) {if(code==='cancelled')setNotice('已取消登录。');else setError(providerError(code).message);}
      else {setNotice('已登录，选择翻译模型后保存。');setDirty(true);await load(connection);}
    };
    void providerAgentLogin(connection.kind,id,event=>{
      if(loginId.current!==id)return;
      if(event.type==='link') {setLink(event);if(connection.kind==='codex'||connection.kind==='kimi')void providerAgentOpenUrl(connection.kind,event.url).catch(()=>{});}
      else void finish(event.error);
    }).catch(problem=>void finish(typeof problem==='string'?problem:'agent-failed'));
  }
  async function validate() {
    const abort=new AbortController(),ticket=generation.current;test.current=abort;setBusy('test');setError('');setNotice('');
    try {
      const result=await testDeepSeekConnection(await localProviderConfig(owner,'connection-test'),abort.signal);
      if(ticket===generation.current)setNotice(result.message);
    } catch(problem) {if(ticket===generation.current){if(abort.signal.aborted)setNotice('已取消验证。');else setError(problem instanceof Error?problem.message:'连接验证失败，请重试。');}}
    finally {if(test.current===abort)test.current=null;if(ticket===generation.current)setBusy('');}
  }
  const install=connection.kind==='codex'?'https://developers.openai.com/codex/cli/':'https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started.html';
  const models=status?.models??[];
  const modelValue=agent?(connection.model==='default'?models[0]?.id??'':connection.model):connection.model;
  const efforts=getReasoningOptions(connection);
  const effortValue=efforts.some(option=>option.value===connection.reasoningEffort)?connection.reasoningEffort:'default';
  const canSave=available&&(!agent||configured)&&(configured||!!key.trim())&&(dirty||!!key.trim()||!selected);

  function card(id:string,title:string,kind:AIConnection['kind'],isAPI=false):ProviderDeckItem {
    const editing=isAPI?!agent:connection.id===id;
    const active=isAPI?!isAgentConnection(chosen):chosen.id===id;
    const connected=editing?configured:known[id];
    const state=editing&&busy==='status'?'正在读取…':editing&&busy==='login'?'等待授权':connected?(isAPI?'已保存密钥':'已登录'):connected===false?(isAPI?'未配置':'未登录'):isAPI?'使用服务商密钥':'账户登录';
    const draft=drafts.current[id];
    return {id:isAPI?'api':kind==='kimi'?'kimi':'codex',name:title,status:state,active,draft:editing?dirty||!!key:!!draft&&(draft.dirty||!!draft.key),icon:isAPI?<KeyRound size={20}/>:<ModelMark kind={kind} size={22}/>,group:isAPI?'api':'agent'};
  }

  return <div className="reading-settings-scroll ai-connection-body">
    <section className="ai-provider-section" aria-labelledby="ai-provider-heading">
      <div className="ai-section-head">
        <h3 id="ai-provider-heading">连接方式</h3>
        {!selected&&<span className="ai-preview-pill">预览中 · 保存后切换</span>}
      </div>
      <ProviderDeck value={agent?connection.kind==='kimi'?'kimi':'codex':'api'} onChange={id=>select(id==='api'?apiId:id)} disabled={locked} items={[card('codex','ChatGPT (Codex)','codex'),card('kimi','Kimi Code','kimi'),card(apiId,'API Key 密钥直连','deepseek',true)]}/>
    </section>
    <form onSubmit={event=>void save(event)} className="ai-settings-form">
      <section className="ai-connection-detail" aria-label={agent?connection.name+'账户':'API Key 配置'}>
        <div className="ai-detail-header">
          <div className="ai-detail-title">
            <span className="ai-detail-icon">{agent?<ModelMark kind={connection.kind} size={18}/>:<KeyRound size={17}/>}</span>
            <strong>{agent?connection.name+' 客户端登录':'API 密钥配置'}</strong>
            <span className={'ai-status-dot'+(configured?' is-ready':'')}>{busy==='status'?'检测中…':configured?(agent?'已登录':'密钥已就绪'):(agent?'未登录':'待填写密钥')}</span>
          </div>
          {agent&&available&&<button type="button" className="ai-refresh-status" disabled={!!busy} onClick={()=>{setError('');void load(connection);}}><RefreshCw size={13}/><span>刷新状态</span></button>}
          {!agent&&configured&&<button type="button" className="ai-remove-key" disabled={!!busy} onClick={()=>void remove()}><Trash2 size={13}/><span>移除 Key</span></button>}
        </div>
        {!available&&<p className="ai-connection-note">{agent?'此环境暂不支持该账户，请使用 Windows 版。':'此环境暂不支持保存 API Key，请使用 Windows 版。'}</p>}
        {agent?<>
          <div className="ai-account-actions">
            {available&&!configured&&busy!=='login'&&<Button type="button" disabled={!!busy} onClick={login}>登录 {connection.name} 客户端</Button>}
            {configured&&<Button type="button" variant="outline" disabled={!!busy} onClick={()=>void remove()}>退出登录</Button>}
            {busy==='login'&&<Button type="button" variant="outline" onClick={()=>{if(loginId.current)void cancelProviderRequest(loginId.current);}}>取消登录</Button>}
          </div>
          {available&&status&&!status.installed&&!configured&&<p className="ai-client-setup-note">若本机尚未配置 {connection.name} CLI 环境，可先<button type="button" className="ai-client-setup-link" disabled={locked} onClick={()=>void providerAgentOpenUrl(connection.kind,install)}>查看客户端配置指引</button>，配置完成后点击上方「登录 {connection.name} 客户端」即可授权。</p>}
          {link&&<div className="ai-login-step"><Button type="button" variant="outline" onClick={()=>void providerAgentOpenUrl(connection.kind,link.url)}>打开登录授权页面</Button>{link.code&&<p>验证码 <strong className="ai-login-code">{link.code}</strong></p>}<p role="status">完成浏览器登录授权后将自动连接。</p></div>}
        </>:<fieldset disabled={!!busy||!available} className="ai-connection-fields">
          <div className="ai-key-field"><span>服务商</span><SettingsChoice key={'provider-'+connection.id} label="API 服务商" value={connection.id} disabled={!!busy||!available} onChange={select} options={apiPresets.map(item=>({value:item.id,label:item.name,connection:item}))}/></div>
          {connection.kind==='openai'&&<label className="ai-key-field"><span>接口地址</span><input aria-label="接口地址" value={connection.endpoint} autoComplete="off" spellCheck={false} onChange={event=>edit({endpoint:event.target.value})}/></label>}
          <label className="ai-key-field"><span>API Key</span><input type="password" autoComplete="off" spellCheck={false} value={key} maxLength={4096} placeholder={configured?'已安全保存，留空保持不变':'填写 API Key'} onChange={event=>{setKey(event.target.value);setNotice('');setError('');}}/></label>
        </fieldset>}
      </section>
      <section className="ai-translation-settings" aria-labelledby="ai-translation-heading">
        <div className="ai-section-head">
          <h3 id="ai-translation-heading">全局翻译模型</h3>
        </div>
        <div className="ai-translation-row">
          <div className="ai-translation-field">
            <span className="ai-sub-label">模型</span>
            <div className="ai-translation-model">
              {connection.kind==='openai'?<><ModelMark kind={connection.kind} connection={connection} size={18}/><input aria-label="翻译模型 ID" value={connection.model==='your-model-id'?'':connection.model} placeholder="模型 ID" disabled={!!busy||!available} spellCheck={false} onChange={event=>edit({model:event.target.value})}/></>:<SettingsChoice key={'model-'+connection.id} label="翻译模型" value={agent&&!models.length?'__empty__':modelValue||'__empty__'} disabled={!!busy||!available||agent&&!configured||agent&&!models.length} onChange={value=>{
                const model=models.find(item=>item.id===value),next={...connection,model:value,vision:model?.vision??connection.vision,reasoningEffort:'default'};edit(next);if(connection.kind==='kimi')void load(next);
              }} options={agent?(models.length?[...models.map(model=>({value:model.id,label:model.name||model.id,connection})),...(!models.some(model=>model.id===modelValue)?[{value:modelValue,label:'当前模型不可用',connection}]:[])]:[{value:'__empty__',label:busy==='status'?'正在读取模型…':configured?'暂无可用模型':'登录后选择模型',connection}]):[{value:connection.model,label:connection.model,connection}]}/>}
            </div>
          </div>
          <div className="ai-translation-field">
            <span className="ai-sub-label">推理强度</span>
            <SettingsChoice key={'effort-'+connection.id} className="ai-translation-effort" label="翻译推理强度" value={effortValue} disabled={!!busy||!available||agent&&!configured||efforts.length<=1} onChange={value=>edit({reasoningEffort:value})} options={efforts.map(option=>({value:option.value,label:option.label}))}/>
          </div>
        </div>
        {connection.kind==='openai'&&<label className="ai-thinking-option"><input type="checkbox" checked={connection.vision} disabled={!!busy||!available} onChange={event=>edit({vision:event.target.checked})}/>模型支持图片</label>}
      </section>
      <div className="ai-settings-footer">
        <div className="ai-settings-actions"><Button type="submit" disabled={!canSave||!!busy}>{busy==='save'?<><LoaderCircle size={15} className="ai-settings-spinner"/>保存中…</>:'保存设置'}</Button>
          {busy==='test'?<Button type="button" variant="outline" onClick={()=>test.current?.abort()}><LoaderCircle size={15} className="ai-settings-spinner"/>取消验证</Button>:<Button type="button" variant="outline" disabled={!available||!selected||!configured||dirty||!!key||!!busy} onClick={()=>void validate()}>验证连接</Button>}
        </div>
        <p className="ai-validation-note">{!selected?'点击「保存设置」后，才会将当前查看的连接设为生效翻译连接。':'验证会发送一次简短请求，使用当前账户额度。'}</p>
        {error&&<p role="alert" className="ai-settings-feedback is-error">{error}</p>}{notice&&<p role="status" className="ai-settings-feedback">{notice}</p>}
      </div>
    </form>
  </div>;
}

function SettingsChoice({label,value,onChange,disabled,options,className=''}:{label:string;value:string;onChange:(value:string)=>void;disabled?:boolean;options:{value:string;label:string;connection?:AIConnection}[];className?:string}) {
  return <Select value={value} onValueChange={next=>{if(!disabled&&!!next&&next!==value&&next!=='__empty__'&&options.some(option=>option.value===next))onChange(next);}} disabled={disabled}>
    <SelectTrigger aria-label={label} className={'ai-settings-select '+className}><SelectValue/></SelectTrigger>
    <SelectContent className="ai-settings-select-menu" position="popper" align="start" sideOffset={5}>
      {options.map(option=><SelectItem key={option.value} value={option.value} className="ai-settings-select-item">{option.connection&&<ModelMark kind={option.connection.kind} connection={option.connection} size={17}/>}<span>{option.label}</span></SelectItem>)}
    </SelectContent>
  </Select>;
}
