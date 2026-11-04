import {env} from 'cloudflare:workers';
import {AnalysisError} from './analysis-material';

/** Canonical Chat Completions URL. Credentials belong in the encrypted key field. */
export function normalizeAIEndpoint(input:string):string {
  let url:URL;
  try{url=new URL(input.trim());}catch{throw new AnalysisError('请输入有效的 HTTPS 接口地址。');}
  const host=url.hostname.toLowerCase();
  if(host==='platform.deepseek.com')throw new AnalysisError('这是 DeepSeek 控制台地址，请使用 https://api.deepseek.com 作为接口地址。');
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port||input.includes('\\'))throw new AnalysisError('接口地址须使用 HTTPS 默认端口，不能包含账号、查询参数或锚点。');
  if(host.length>253||!host.includes('.')||!host.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))||/^\d+(?:\.\d+)*$/.test(host)||/(?:^|\.)(?:localhost|local|internal|lan|home|test|invalid|example|onion)$/.test(host)||host==='metadata.google.internal')throw new AnalysisError('请使用公开 AI 服务的域名，不支持 IP 地址、内网或本机接口。');
  let pathname=url.pathname.replace(/\/+$/,'');
  if(/\/(?:responses|messages)$/.test(pathname))throw new AnalysisError('当前支持 Chat Completions 兼容接口，请填写服务商的兼容地址。');
  if(!pathname)pathname='/v1';
  if(!pathname.endsWith('/chat/completions'))pathname+='/chat/completions';
  if(!/^\/[A-Za-z0-9._~!$&'()*+,;=:@/\-]+$/.test(pathname)||pathname.length>1500)throw new AnalysisError('接口路径格式无效。');
  url.pathname=pathname;return url.href;
}

export function isPublicAIAddress(value:string):boolean {
  const parts=value.split('.');
  if(parts.length===4&&parts.every(part=>/^\d{1,3}$/.test(part)&&Number(part)<=255)){
    const [a,b,c]=parts.map(Number);
    return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===168||(b===0&&(c===0||c===2))||(b===88&&c===99)))||(a===198&&(b===18||b===19||(b===51&&c===100)))||(a===203&&b===0&&c===113));
  }
  // Restrict IPv6 to global unicast; mapped/translated IPv4, loopback, link-local,
  // multicast, ULA, documentation and transition ranges are intentionally excluded.
  if(!/^[a-f\d:]+$/i.test(value)||!value.includes(':'))return false;
  const halves=value.toLowerCase().split('::');if(halves.length>2)return false;
  const left=halves[0]?halves[0].split(':'):[],right=halves[1]?halves[1].split(':'):[];
  if([...left,...right].some(part=>!/^[a-f\d]{1,4}$/.test(part)))return false;
  const missing=8-left.length-right.length;if(halves.length===1?missing!==0:missing<1)return false;
  const groups=[...left,...Array(missing).fill('0'),...right].map(part=>parseInt(part,16));
  const [a,b]=groups;
  return a>=0x2000&&a<=0x3fff&&a!==0x2002&&!(a===0x2001&&(b<0x200||b===0xdb8))&&!(a===0x3fff&&b<0x1000);
}

const verifiedHosts=new Map<string,number>();
// These provider-owned public hosts avoid a separate DNS round trip on the
// common path. Arbitrary compatible hosts are checked below before credentials
// are sent. Workerd's public-only outbound network remains the final boundary.
const publicProviders=new Set(['api.openai.com','api.deepseek.com','api.siliconflow.cn','api.siliconflow.com','dashscope.aliyuncs.com','dashscope-intl.aliyuncs.com','openrouter.ai','api.moonshot.cn','api.moonshot.ai','open.bigmodel.cn','ark.cn-beijing.volces.com']);
export async function assertPublicAIEndpoint(input:string,signal?:AbortSignal,resolver:typeof fetch=(url,init)=>globalThis.fetch(url,init)):Promise<string>{
  const canonical=normalizeAIEndpoint(input),host=new URL(canonical).hostname;
  if(publicProviders.has(host)||/^[a-z0-9-]+\.(?:cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/.test(host))return canonical;
  // Miniflare permits private networks for local development. Arbitrary hostnames
  // require the deployed public-only Workers transport, not a DNS-only check
  // susceptible to rebinding. This switch is never supplied by the browser.
  if(env.AI_PUBLIC_EGRESS_ONLY!=='true')throw new AnalysisError('本地预览仅支持常见公共 AI 服务商；自建域名请在正式部署后测试。',400);
  if((verifiedHosts.get(host)||0)>Date.now())return canonical;
  try{
    const results=await Promise.all(['A','AAAA'].map(async type=>{
      const response=await resolver(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,{headers:{Accept:'application/dns-json'},redirect:'error',signal});
      if(!response.ok)throw new Error('DNS failed');
      const text=await response.text();if(text.length>32768)throw new Error('DNS oversized');
      const data=JSON.parse(text) as {Status?:number;Answer?:Array<{type:number;data:string;TTL?:number}>};
      if(data.Status!==0)throw new Error('DNS failed');
      return (data.Answer||[]).filter(answer=>answer.type===1||answer.type===28);
    }));
    const addresses=results.flat();
    if(!addresses.length||addresses.some(answer=>!isPublicAIAddress(answer.data)))throw new Error('Non-public destination');
    if(verifiedHosts.size>=128)verifiedHosts.clear();
    const ttl=Math.max(0,Math.min(60,...addresses.map(answer=>Number.isFinite(answer.TTL)?answer.TTL!:0)));
    if(ttl)verifiedHosts.set(host,Date.now()+ttl*1000);
    return canonical;
  }catch{
    if(signal?.aborted)throw new AnalysisError('本次分析已取消或超时。',504);
    throw new AnalysisError('无法确认该接口为可访问的公网地址，请检查服务商地址。',400);
  }
}
