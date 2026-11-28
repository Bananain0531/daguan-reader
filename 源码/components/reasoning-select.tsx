import {useCallback,useEffect,useRef,useState} from 'react';
import {ChevronDown,LoaderCircle,RotateCcw} from 'lucide-react';
import {Slider as SliderPrimitive} from 'radix-ui';
import {activeConnection,getAgentModels,getReasoningOptions,isAgentConnection,readConnections,savedConnection,savedModelChoices,saveConnection,setReasoningEffort,type AIConnection,type AISelectionScope} from '@/lib/local-assist/connections';
import {agentConnectionStatus} from '@/lib/local-assist/connection';
import {AI_CONNECTION_CHANGED,AI_CONNECTION_REFRESH} from '@/lib/ai-connection-events';
import {DEEPSEEK_MODEL} from '@/lib/local-assist/settings';
import {Popover,PopoverContent,PopoverTrigger} from './ui/popover';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from './ui/select';
import {ModelMark,connectionModelName} from './model-mark';
import './reasoning-select.css';

function connectionModels(connection:AIConnection) {
  if(isAgentConnection(connection))return getAgentModels(connection.kind);
  if(connection.kind==='deepseek')return [{id:DEEPSEEK_MODEL,name:DEEPSEEK_MODEL,efforts:['low','medium','high'],vision:connection.vision}];
  return savedModelChoices(connection.id).filter(c=>c.model!=='your-model-id').map(c=>({id:c.model,name:c.model,efforts:['low','medium','high'],vision:c.vision}));
}

export function ReasoningSelect({disabled=false,scope,variant='chat'}:{disabled?:boolean;scope:AISelectionScope;variant?:'chat'|'settings'}) {
  const [connection,update]=useState(()=>activeConnection(scope));
  const [open,setOpen]=useState(false),[loading,setLoading]=useState(false),[saveError,setSaveError]=useState('');
  const [draftEffort,setDraftEffort]=useState<string|null>(null);
  const [catalogError,setCatalogError]=useState(false);
  const request=useRef(0);
  const refreshCatalog=useCallback(()=>{
    const selected=activeConnection(scope);
    const token=++request.current;
    if(!isAgentConnection(selected)){setLoading(false);setCatalogError(false);return;}
    setLoading(true);
    // Catalogs are deliberately in memory. A direct return to the reader after
    // reload must load capabilities without opening the connection settings.
    void agentConnectionStatus(selected.kind,selected.model).then(()=>{
      if(token===request.current){setCatalogError(false);update(activeConnection(scope));}
    },()=>{if(token===request.current)setCatalogError(true);}).finally(()=>{if(token===request.current)setLoading(false);});
  },[scope]);
  useEffect(()=>{
    const changed=()=>update(activeConnection(scope));
    changed();
    window.addEventListener(AI_CONNECTION_CHANGED,changed);
    window.addEventListener(AI_CONNECTION_REFRESH,changed);
    window.addEventListener('storage',changed);
    return()=>{++request.current;window.removeEventListener(AI_CONNECTION_CHANGED,changed);window.removeEventListener(AI_CONNECTION_REFRESH,changed);window.removeEventListener('storage',changed);};
  },[scope]);
  useEffect(()=>{setDraftEffort(null);setSaveError('');refreshCatalog();},[connection.kind,connection.model,refreshCatalog]);
  useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
  const models=connectionModels(connection),currentModel=models.find(model=>model.id===connection.model)||(connection.model==='default'?models[0]:undefined);
  const modelName=connectionModelName(connection);
  const options=getReasoningOptions(connection);
  const selected=options.find(option=>option.value===(draftEffort??connection.reasoningEffort))||options[0];
  const position=options.indexOf(selected),maximum=Math.max(1,options.length-1);
  const chooseModel=(id:string)=>{
    const model=models.find(item=>item.id===id);if(!model||disabled)return;
    const latest=activeConnection(scope);if(latest.id!==connection.id)return;
    const next={...latest,model:model.id,vision:model.vision};
    if(!getReasoningOptions(next).some(option=>option.value===next.reasoningEffort))next.reasoningEffort='default';
    try{saveConnection(next,scope);setDraftEffort(null);setSaveError('');update(next);}catch{setSaveError('未能保存模型，请重试。');}
  };
  const chooseEffort=(index:number)=>{
    const option=options[index];if(!option||disabled)return;
    const latest=activeConnection(scope);if(latest.id!==connection.id||latest.model!==connection.model){setDraftEffort(null);update(latest);return;}
    try{setReasoningEffort(option.value,scope);setDraftEffort(null);setSaveError('');update(activeConnection(scope));}catch{setDraftEffort(null);setSaveError('未能保存推理强度，请重试。');}
  };
  const connections=readConnections().connections;
  const chooseConnection=(id:string)=>{
    if(disabled||!id||!connections.some(item=>item.id===id))return;
    try{const next=savedConnection(id,scope);saveConnection(next,scope);setDraftEffort(null);setSaveError('');update(next);}catch{setSaveError('未能保存连接，请重试。');}
  };
  if(variant==='settings')return <div className="model-effort-settings" role="group" aria-label="预处理 AI 设置" data-ai-scope={scope}>
    <label><span>预处理连接</span><Select key={'connection:'+scope} value={connection.id} onValueChange={chooseConnection} disabled={disabled}>
      <SelectTrigger className="model-effort-setting-trigger" aria-label="预处理连接"><SelectValue/></SelectTrigger>
      <SelectContent className="model-effort-models" position="popper" align="start" collisionPadding={12}>
        {connections.map(item=><SelectItem key={item.id} value={item.id} className="model-effort-option"><ModelMark kind={item.kind} connection={item}/><span>{item.name}</span></SelectItem>)}
      </SelectContent>
    </Select></label>
    <div className="model-effort-settings-row">
      <label><span>预处理模型</span><Select key={'model:'+scope+':'+connection.id} value={currentModel?.id??''} onValueChange={chooseModel} disabled={disabled||models.length===0}>
        <SelectTrigger className="model-effort-setting-trigger" aria-label="预处理模型" aria-busy={loading}>
          <ModelMark kind={connection.kind} connection={connection}/><SelectValue>{loading&&!models.length?'正在读取模型…':modelName}</SelectValue>
        </SelectTrigger>
        <SelectContent className="model-effort-models" position="popper" align="start" collisionPadding={12}>
          {models.map(model=><SelectItem key={model.id} value={model.id} textValue={model.name||model.id} className="model-effort-option"><ModelMark kind={connection.kind} connection={{...connection,model:model.id}}/><span>{model.name||model.id}</span></SelectItem>)}
        </SelectContent>
      </Select></label>
      <label><span>推理强度</span><Select key={'effort:'+scope+':'+connection.id+':'+connection.model} value={selected.value} onValueChange={value=>chooseEffort(options.findIndex(option=>option.value===value))} disabled={disabled||options.length<=1}>
        <SelectTrigger className="model-effort-setting-trigger" aria-label="预处理推理强度"><SelectValue/></SelectTrigger>
        <SelectContent className="model-effort-models" position="popper" align="end" collisionPadding={12}>
          {options.map(option=><SelectItem key={option.value} value={option.value} className="model-effort-option">{option.label}</SelectItem>)}
        </SelectContent>
      </Select></label>
    </div>
    <small className="model-effort-recommend">书籍预处理不推荐使用重模型或高推理强度</small>
    {(catalogError||!loading&&!models.length)&&(isAgentConnection(connection)?<button type="button" className="model-effort-retry" disabled={disabled} onClick={refreshCatalog}>{catalogError?'模型目录未读取，点击重试':'暂无可用模型，重新读取'}</button>:<p className="model-effort-status">请先在 AI 设置中配置模型</p>)}
    {loading&&!models.length&&<p className="model-effort-status" role="status"><LoaderCircle size={13}/>正在读取模型…</p>}
    {saveError&&<p className="model-effort-status" role="alert">{saveError}</p>}
  </div>;
  return <div className="chat-reasoning model-effort-control">
    <Popover open={open} onOpenChange={value=>{setOpen(value);setDraftEffort(null);if(value)refreshCatalog();}}>
      <PopoverTrigger asChild><button type="button" className="model-effort-trigger" aria-label="模型与推理强度" disabled={disabled} title={`${modelName} · ${selected.label}`}>
        <ModelMark kind={connection.kind} connection={connection}/><span className="model-effort-name">{modelName}</span><span className="model-effort-value">{selected.label}</span><ChevronDown size={12}/>
      </button></PopoverTrigger>
      <PopoverContent className="model-effort-panel" aria-label="模型与推理强度" side="top" align="start" sideOffset={8} collisionPadding={12} onEscapeKeyDown={event=>event.stopPropagation()}>
        {connections.length>1&&<Select value={connection.id} onValueChange={chooseConnection} disabled={disabled}>
          <SelectTrigger className="model-effort-model model-effort-connection" aria-label="问答连接"><SelectValue/></SelectTrigger>
          <SelectContent className="model-effort-models" position="popper" side="top" align="start" collisionPadding={12}>
            {connections.map(item=><SelectItem key={item.id} value={item.id} className="model-effort-option"><ModelMark kind={item.kind} connection={item}/><span>{item.name}</span></SelectItem>)}
          </SelectContent>
        </Select>}
        <Select value={currentModel?.id??''} onValueChange={chooseModel} disabled={disabled||models.length===0}>
          <SelectTrigger className="model-effort-model" aria-label="选择模型" aria-busy={loading}>
            <ModelMark kind={connection.kind} connection={connection}/><SelectValue>{loading&&!models.length?'正在读取模型…':modelName}</SelectValue>
          </SelectTrigger>
          <SelectContent className="model-effort-models" position="popper" side="top" align="start" sideOffset={5} collisionPadding={12} onEscapeKeyDown={event=>event.stopPropagation()}>
            {models.map(model=><SelectItem key={model.id} value={model.id} textValue={model.name||model.id} className="model-effort-option"><ModelMark kind={connection.kind} connection={{...connection,model:model.id}}/><span>{model.name||model.id}</span></SelectItem>)}
          </SelectContent>
        </Select>
        <div className="model-effort-heading"><span>推理强度</span><output aria-live="polite">{selected.label}</output><button type="button" aria-label="恢复默认推理强度" title="恢复默认" disabled={disabled||selected.value==='default'} onClick={()=>chooseEffort(0)}><RotateCcw size={14}/></button></div>
        <div className="model-effort-slider-wrap">
          <SliderPrimitive.Root className="model-effort-slider" min={0} max={maximum} step={1} value={[position]} disabled={disabled||options.length<=1} onValueChange={values=>setDraftEffort(options[values[0]]?.value??null)} onValueCommit={values=>chooseEffort(values[0])}>
            <SliderPrimitive.Track className="model-effort-track"><SliderPrimitive.Range className="model-effort-range"/></SliderPrimitive.Track>
            <SliderPrimitive.Thumb className="model-effort-thumb" aria-label="AI 推理强度" aria-valuetext={selected.label}/>
          </SliderPrimitive.Root>
          <div className="model-effort-ticks" aria-hidden="true">{options.map(option=><i key={option.value}/>)}</div>
        </div>
        {(catalogError||!loading&&!models.length)&&(isAgentConnection(connection)?<button type="button" className="model-effort-retry" onClick={refreshCatalog}>{catalogError?'模型目录未读取，点击重试':'暂无可用模型，重新读取'}</button>:<p className="model-effort-status">请先在 AI 设置中配置模型</p>)}
        {loading&&!models.length&&<p className="model-effort-status" role="status"><LoaderCircle size={13}/>正在读取模型…</p>}
        {saveError&&<p className="model-effort-status" role="alert">{saveError}</p>}
      </PopoverContent>
    </Popover>
  </div>;
}
