/** Public UI metadata only. Model availability and paid search permissions are tested with the user's account. */
export const AI_SERVICE_IDS=['generic','deepseek','qwen','doubao','glm','kimi'] as const;
export type AIServiceId=typeof AI_SERVICE_IDS[number];
export const AI_SEARCH_PROTOCOLS=['none','deepseek','qwen','doubao','glm','kimi'] as const;
export type AISearchProtocol=typeof AI_SEARCH_PROTOCOLS[number];
type Preset={id:AIServiceId;label:string;baseUrl:string;models:readonly string[];visionModels?:readonly string[];searchProtocol:AISearchProtocol;searchNote:string};
export const AI_SERVICE_PRESETS:readonly Preset[]=[
  {id:'generic',label:'其他 / 第三方兼容接口',baseUrl:'',models:[],searchProtocol:'none',searchNote:'联网取决于服务商是否转发对应的搜索协议，请选择协议后检测。'},
  {id:'deepseek',label:'DeepSeek',baseUrl:'https://api.deepseek.com',models:['deepseek-flash','deepseek-v4-pro'],visionModels:['deepseek-flash'],searchProtocol:'deepseek',searchNote:'使用该账号的原生联网工具；需模型和账号支持。'},
  {id:'qwen',label:'通义千问 · 百炼',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',models:['qwen-plus','qwen-flash','qwen-max'],visionModels:['qwen3.8-flash','qwen3.7-plus'],searchProtocol:'qwen',searchNote:'通过百炼原生接口读取搜索来源；模型和地域须支持联网搜索。'},
  {id:'doubao',label:'豆包 · 火山方舟',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',models:['doubao-seed-2-1-pro-260915'],searchProtocol:'doubao',searchNote:'需在方舟开通豆包搜索，并填写支持工具调用的模型或推理接入点。'},
  {id:'glm',label:'智谱 · GLM',baseUrl:'https://open.bigmodel.cn/api/paas/v4',models:['glm-4.7','glm-4-air'],searchProtocol:'glm',searchNote:'使用智谱联网工具；可用性与搜索费用由该账号的权限决定。'},
  {id:'kimi',label:'Kimi · 月之暗面',baseUrl:'https://api.moonshot.cn/v1',models:['kimi-k2.6','kimi-k2.5'],searchProtocol:'none',searchNote:'当前支持阅读分析；联网来源校验尚未适配，暂不开放联网。'},
];
export function getAIServicePreset(id:AIServiceId){return AI_SERVICE_PRESETS.find(preset=>preset.id===id)!;}
export function validateAIServiceEndpoint(service:AIServiceId,endpoint:string){
  if(service==='generic')return;
  const url=new URL(endpoint),host=url.hostname,path=url.pathname;
  const allowed=service==='deepseek'?host==='api.deepseek.com'&&/^\/(?:v1\/)?chat\/completions$/.test(path)
    :service==='qwen'?(host==='dashscope.aliyuncs.com'||host==='dashscope-intl.aliyuncs.com'||/^[a-z0-9-]+\.(?:cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/.test(host))&&path==='/compatible-mode/v1/chat/completions'
    :service==='doubao'?host==='ark.cn-beijing.volces.com'&&path==='/api/v3/chat/completions'
    :service==='glm'?host==='open.bigmodel.cn'&&path==='/api/paas/v4/chat/completions'
    :['api.moonshot.cn','api.moonshot.ai'].includes(host)&&path==='/v1/chat/completions';
  if(!allowed)throw new Error('所选服务商与接口地址不匹配；第三方中转站请选择“其他 / 第三方兼容接口”。');
}
