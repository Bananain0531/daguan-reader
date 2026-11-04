'use client';
import {useState} from 'react';
import {activateWebUpdate} from '@/lib/app-update/activity';
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid update response');return value as Record<string,unknown>;}
export default function Updates(){
 const [result,setResult]=useState<Record<string,unknown>|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 async function check(){setBusy(true);setMessage('');try{const response=await fetch('/api/app-update',{cache:'no-store'});const body=record(await response.json());if(body.configured&&body.buildId){const build=await fetch('/app-build.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);if(build&&typeof build==='object'&&'buildId' in build)body.available=body.channel==='stable'&&(body.available||body.buildId!==build.buildId);}if(!response.ok)throw new Error(String(body.error));setResult(body);}catch(e){setMessage(String(e));}finally{setBusy(false);}}
 async function apply(){if(!confirm('请确认所有标签页的资料操作已结束。现在刷新并启用服务器上的新版本？'))return;try{await activateWebUpdate();}catch(e){setMessage(String(e));}}
 return <main className="mx-auto max-w-2xl space-y-4 p-8"><h1 className="text-2xl font-bold">应用更新</h1><p>当前版本：{String(result?.currentVersion||'0.1.0')} · stable</p><p>更新保留本地资料。导入、导出、预处理期间请勿刷新。</p><button disabled={busy} onClick={check}>检查更新</button>{result&&<section aria-live="polite"><p>{!result.configured?'尚未配置版本发布源':result.available?result.compatible?'发现新版本，可刷新启用':'新版本与当前数据版本不兼容，暂不能更新':'当前渠道没有可用的新版本'}</p><pre className="whitespace-pre-wrap">{String(result.notes||'')}</pre>{result.available===true&&result.compatible===true&&<button onClick={apply}>确认刷新更新</button>}</section>}<p role="status">{message}</p><p>原生 App 更新器尚未配置，将在打包时接入平台签名和安装验证。</p></main>;
}
