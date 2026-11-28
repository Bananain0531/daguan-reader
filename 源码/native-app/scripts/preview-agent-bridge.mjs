import {spawn} from 'node:child_process';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {StringDecoder} from 'node:string_decoder';

const BASE = '/__reader_agent';
const METHODS = new Set(['agent-status', 'agent-login', 'agent-logout', 'request', 'web-request', 'cancel', 'key-status', 'key-save', 'key-remove', 'balance']);
const REQUEST_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ERROR_CODES = new Set(['forbidden','invalid-request','unavailable','timeout','cancelled','response-too-large','output-backpressure','interrupted','busy','agent-unavailable','agent-signed-out','agent-failed','unsupported-platform','unsupported-capability','missing-key','invalid-key','credential-store','unauthorized','rate-limited','usage-limit-exceeded','request-budget-exceeded','context-too-long','service-busy','provider-failed']);
const safeError = value => ERROR_CODES.has(value) ? value : 'agent-failed';
const exactKeys = (value, allowed) => value && !Array.isArray(value) && typeof value === 'object' && Object.keys(value).every(key => allowed.includes(key));

const validProfile=value=>typeof value==='string' && /^[a-z0-9-]{1,48}$/.test(value) && !['codex','kimi'].includes(value);
function validConnection(c) {
  if(!exactKeys(c,['id','kind','name','endpoint','model','vision','jsonMode','reasoningEffort']))return false;
  if(['codex','kimi'].includes(c.kind))return c.id===c.kind && c.endpoint==='';
  if(c.kind!=='openai'||!validProfile(c.id)||c.id==='deepseek'||typeof c.endpoint!=='string'||c.endpoint.length>500)return false;
  try {const u=new URL(c.endpoint);return u.protocol==='https:'&&!!u.hostname&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}
}
function validCall(call) {
  if (!exactKeys(call,['id','method','params']) || typeof call.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(call.id) || !METHODS.has(call.method)) return false;
  const p=call.params;
  switch(call.method) {
    case 'key-status': case 'key-remove': return exactKeys(p,['profile']) && validProfile(p.profile);
    case 'key-save': return exactKeys(p,['profile','key']) && validProfile(p.profile) && typeof p.key==='string' && /^[!-~]{1,512}$/.test(p.key);
    case 'balance': return exactKeys(p,[]);
    case 'agent-status': return exactKeys(p,['kind','model']) && ['codex','kimi'].includes(p.kind) && (p.model===undefined || typeof p.model==='string' && /^[a-zA-Z0-9._:/+@-]{1,120}$/.test(p.model));
    case 'agent-login': return exactKeys(p,['kind','requestId']) && ['codex','kimi'].includes(p.kind) && typeof p.requestId==='string' && REQUEST_ID.test(p.requestId);
    case 'agent-logout': return exactKeys(p,['kind']) && ['codex','kimi'].includes(p.kind);
    case 'cancel': return exactKeys(p,['requestId']) && typeof p.requestId==='string' && REQUEST_ID.test(p.requestId);
    case 'web-request': return exactKeys(p,['requestId','body']) && typeof p.requestId==='string' && REQUEST_ID.test(p.requestId) && (
      p.body?.kind==='search' && exactKeys(p.body,['kind','query','limit']) && typeof p.body.query==='string' && p.body.query.trim().length>0 && [...p.body.query].length<=256 && !/[\x00-\x1f\x7f]/.test(p.body.query) && !p.body.query.includes('://') && (p.body.limit===undefined || Number.isInteger(p.body.limit)&&p.body.limit>=1&&p.body.limit<=5) ||
      p.body?.kind==='read' && exactKeys(p.body,['kind','url']) && typeof p.body.url==='string' && p.body.url.length<=2048 && /^https?:\/\//.test(p.body.url)
    );
    case 'request': return exactKeys(p,['requestId','body']) && typeof p.requestId==='string' && REQUEST_ID.test(p.requestId) &&
      exactKeys(p.body,['connection','model','system','prompt','images','thinking','stream','task']) && (p.body.task===undefined||p.body.task==='preprocess') && (p.body.connection==null ? p.body.model==='deepseek-flash' : validConnection(p.body.connection));
    default: return false;
  }
}

/**
 * Explicitly enabled local development transport. The executable speaks JSON
 * lines and is built from provider-service/src/bin/preview-agent.rs.
 * spawnProcess is injectable for synthetic tests; never sourced from HTTP.
 */
export function previewAgentBridge({executable, spawnProcess=spawn, maxBodyBytes=7_100_000, requestTimeoutMs=100_000, preprocessingTimeoutMs=310_000, loginTimeoutMs=610_000}={}) {
  if (!executable || !isAbsolute(executable)) throw new Error('preview-agent requires an absolute executable path');
  let child=null, stopped=false, token=randomBytes(32).toString('hex');
  let counter=0;
  const pending=new Map();
  const completedRequests=new Map();
  let stopServer=()=>{};
  function retire(proc) {
    if (!proc) return;
    proc.stdin.end();
    const killer=setTimeout(()=>proc.kill(),2000); killer.unref();
    proc.once('exit',()=>clearTimeout(killer));
  }
  const tokenMatches=value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value) && value.length===token.length && timingSafeEqual(Buffer.from(value),Buffer.from(token));

  function cleanup(entry) {
    clearTimeout(entry.timer);
    entry.response.off('close',entry.onClose);
  }
  function finish(entry, message) {
    if (!pending.delete(entry.wireId)) return;
    cleanup(entry);
    if (!entry.response.destroyed) entry.response.end(JSON.stringify({...message,id:entry.id})+'\n');
  }
  function failWorker() {
    const old=child; child=null;
    retire(old);
    for (const entry of [...pending.values()]) finish(entry,{error:'interrupted'});
  }
  function send(value) {
    if (!child || child.killed || !child.stdin.writable) return false;
    try {child.stdin.write(JSON.stringify(value)+'\n'); return true;} catch {return false;}
  }
  function cancelEntry(entry) {
    if (entry.requestId && !send({id:`cancel-${++counter}`,method:'cancel',params:{requestId:entry.requestId}})) failWorker();
  }
  function startWorker() {
    if (stopped) return false;
    if (child) return true;
    let proc;
    try {proc=spawnProcess(executable,[],{stdio:['pipe','pipe','ignore'],windowsHide:true,shell:false});} catch {return false;}
    child=proc;
    let buffer='', bytes=0;
    const decoder=new StringDecoder('utf8');
    const failure=()=>{if (child===proc) failWorker();};
    proc.on('error',failure);
    proc.on('exit',failure);
    proc.stdin.on('error',failure);
    proc.stdout.on('data',chunk=>{
      if (child!==proc) return;
      bytes+=chunk.length;
      if (bytes>8_000_000) {failure();return;}
      buffer+=decoder.write(chunk);
      let newline;
      while ((newline=buffer.indexOf('\n'))>=0) {
        const line=buffer.slice(0,newline); buffer=buffer.slice(newline+1); bytes=Buffer.byteLength(buffer);
        let message;
        try {message=JSON.parse(line);} catch {failure();return;}
        const entry=pending.get(message?.id);
        if (!entry) continue; // Cancellation acknowledgements have no HTTP consumer.
        if ('error' in message) {finish(entry,{error:safeError(message.error)});continue;}
        if ('result' in message) {finish(entry,{result:message.result});continue;}
        if (!('event' in message)) {failure();return;}
        // The trusted helper emits public events only. Never forward stderr,
        // executable failures, raw exceptions or request content.
        if (message.event?.type==='finished' && message.event.error) message.event.error=safeError(message.event.error);
        const wire=JSON.stringify({id:entry.id,event:message.event})+'\n';
        // write(false) is ordinary socket backpressure, not disconnection.
        // Let Node drain its buffer; bound each slow consumer independently so
        // pausing one HTTP response cannot stall the multiplexed CLI stdout.
        if (entry.response.destroyed) {
          cancelEntry(entry); finish(entry,{error:'cancelled'});
        } else if (entry.response.writableLength+Buffer.byteLength(wire)>8_000_000) {
          cancelEntry(entry); finish(entry,{error:'output-backpressure'});
        } else {
          try {entry.response.write(wire);} catch {cancelEntry(entry);finish(entry,{error:'interrupted'});}
        }
      }
    });
    return true;
  }
  function stop() {
    if (stopped) return;
    stopped=true; token='';
    const proc=child; child=null;
    for (const entry of [...pending.values()]) finish(entry,{error:'cancelled'});
    // EOF lets Rust drop every provider future and its kill_on_drop child.
    retire(proc);
    completedRequests.clear();
  }
  function deny(res,status,code) {
    res.statusCode=status;
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.end(JSON.stringify({error:code}));
  }
  async function middleware(req,res,next,server) {
    const path=req.url?.split('?')[0];
    if (!path?.startsWith(BASE+'/')) {next();return;}
    const address=server.httpServer?.address();
    if (stopped || !address || typeof address==='string' || address.address!=='127.0.0.1' || req.socket.remoteAddress!=='127.0.0.1') {deny(res,403,'forbidden');return;}
    const host=`127.0.0.1:${address.port}`;
    const origin=`http://${host}`;
    if (req.headers.host!==host || req.headers.origin!==undefined && req.headers.origin!==origin ||
        req.headers['sec-fetch-site']!==undefined && req.headers['sec-fetch-site']!=='same-origin' || req.headers['x-reader-preview']!=='1') {deny(res,403,'forbidden');return;}
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    if (path===BASE+'/session' && req.method==='GET') {
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.end(JSON.stringify({token,kinds:['codex','kimi'],apiKeys:true}));return;
    }
    if (path!==BASE+'/rpc' || req.method!=='POST') {deny(res,405,'forbidden');return;}
    if (req.headers.origin!==origin || !tokenMatches(req.headers['x-reader-token']) || req.headers['content-type']?.split(';')[0].trim()!=='application/json') {deny(res,403,'forbidden');return;}
    if (Number(req.headers['content-length'])>maxBodyBytes) {deny(res,413,'response-too-large');req.resume();return;}
    let chunks=[],length=0;
    try {
      for await(const chunk of req) {length+=chunk.length;if(length>maxBodyBytes){deny(res,413,'response-too-large');return;}chunks.push(chunk);}
    } catch {if(!res.destroyed) deny(res,400,'invalid-request');return;}
    if (res.destroyed) return;
    let call;
    try {call=JSON.parse(Buffer.concat(chunks).toString('utf8'));} catch {deny(res,400,'invalid-request');return;}
    chunks=[];
    if (!validCall(call)) {deny(res,400,'invalid-request');return;}
    if (pending.size>=10 && call.method!=='cancel') {deny(res,429,'busy');return;}
    // Avoid accidental double submission of a login or generation. This table
    // contains UUIDs only, never prompts or model responses.
    if (['request','web-request','agent-login'].includes(call.method)) {
      const now=Date.now();
      for(const [id,until] of completedRequests) if(until<now) completedRequests.delete(id);
      if(completedRequests.has(call.params.requestId)){deny(res,409,'busy');return;}
      if(completedRequests.size>=1024){deny(res,429,'busy');return;}
      // Keep the id beyond its deadline so a timed-out submission cannot be
      // replayed immediately while its provider outcome is still uncertain.
      completedRequests.set(call.params.requestId,now+Math.max(requestTimeoutMs,preprocessingTimeoutMs,loginTimeoutMs)+60_000);
    }
    if (!startWorker()) {deny(res,503,'agent-unavailable');return;}
    const wireId=`rpc-${++counter}`;
    res.setHeader('Content-Type','application/x-ndjson; charset=utf-8');
    res.setHeader('X-Accel-Buffering','no');
    res.flushHeaders();
    const entry={wireId,id:call.id,response:res,requestId:['request','web-request','agent-login'].includes(call.method)?call.params.requestId:null};
    entry.onClose=()=>{if(pending.has(wireId)){cancelEntry(entry);pending.delete(wireId);cleanup(entry);}};
    const timeoutMs=call.method==='agent-login'?loginTimeoutMs:call.method==='web-request'?Math.min(31000,requestTimeoutMs):call.method==='request'&&call.params.body.task==='preprocess'?preprocessingTimeoutMs:requestTimeoutMs;
    entry.timer=setTimeout(()=>{cancelEntry(entry);finish(entry,{error:'timeout'});},timeoutMs);
    entry.timer.unref();
    res.on('close',entry.onClose);
    pending.set(wireId,entry);
    if(!send({...call,id:wireId})) {cancelEntry(entry);finish(entry,{error:'unavailable'});}
  }
  return {
    name:'reader-local-agent-preview',
    apply:(_config,env)=>env.command==='serve' && env.mode!=='production',
    config() {return {define:{'import.meta.env.READER_AGENT_PREVIEW':'true'}};},
    configureServer(server) {
      if (server.config?.mode==='production' || server.config?.server?.host!=='127.0.0.1') return;
      server.middlewares.use((req,res,next)=>{void middleware(req,res,next,server).catch(()=>{if(!res.destroyed)deny(res,500,'unavailable');});});
      stopServer=stop;
      server.httpServer?.once('close',stop);
    },
    closeBundle() {stopServer();},
  };
}
