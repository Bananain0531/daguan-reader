import {env} from 'cloudflare:workers';
import {charge,cost,integer,validatePrice,type Price} from './money';
import {validateNewPrice,type SelectedPrice} from './pricing';
export async function reconcile(actor:string,id:string,action:string,body:Record<string,unknown>){
 const db=env.DB!;
 const preview=action==='preview';if(preview)action='settle';
 if(!['settle','release'].includes(action))throw new Error('Invalid action');
 const key=body.idempotencyKey,evidence=body.evidence,reason=body.reason;
 if(typeof key!=='string'||!/^[a-zA-Z0-9:_-]{8,120}$/.test(key)||typeof evidence!=='string'||!evidence.trim()||evidence.length>2000||typeof reason!=='string'||!reason.trim()||reason.length>1000)throw new Error('Evidence, reason and idempotency key required');
 const allowed=action==='settle'?['idempotencyKey','evidence','reason','cacheHit','cacheMiss','completion','responseId','responseModel','tariffPeriod','providerChargeMicros']:['idempotencyKey','evidence','reason','noCharge'];
 if(Object.keys(body).some(k=>!allowed.includes(k)))throw new Error('Unexpected field');
 let usage:Record<string,number>|null=null,responseId:string|null=null,responseModel:string|null=null;
 if(action==='settle'){
 const hit=integer(body.cacheHit),miss=integer(body.cacheMiss),output=integer(body.completion);
 if(!Number.isSafeInteger(hit+miss)||!Number.isSafeInteger(hit+miss+output))throw new Error('Token overflow');
 if(typeof body.responseId!=='string'||!body.responseId.trim()||body.responseId.length>200||typeof body.responseModel!=='string'||!body.responseModel.trim()||body.responseModel.length>200)throw new Error('Response identity required');
 responseId=body.responseId;responseModel=body.responseModel;
 usage={prompt_cache_hit_tokens:hit,prompt_cache_miss_tokens:miss,completion_tokens:output,prompt_tokens:hit+miss,total_tokens:hit+miss+output};
 }else if(body.noCharge!==true)throw new Error('Explicit no-charge confirmation required');
 const payload=JSON.stringify({actor,id,action,evidence,reason,usage,responseId,responseModel,noCharge:action==='release',...(body.tariffPeriod!==undefined||body.providerChargeMicros!==undefined?{tariffPeriod:body.tariffPeriod,providerChargeMicros:body.providerChargeMicros}:{})});
 const replay=async()=>{const prior=await db.prepare('SELECT payload FROM billing_reconciliations WHERE id=?').bind(key).first<{payload:string}>();if(prior){if(prior.payload!==payload)throw new Error('Idempotency conflict');return true;}return false;};
 if(!preview&&await replay())return;
 const row=await db.prepare('SELECT * FROM billing_reservations WHERE id=?').bind(id).first<{status:string;reason:string;price_json:string;model:string;reserved_amount:number}>();
 if(!row||row.status!=='pending'||!row.reason?.startsWith('usage_unknown:'))throw new Error('Reservation is not unknown pending');
 let actual:number|null=null,amount:number|null=null;
 if(usage){let p=validatePrice(JSON.parse(row.price_json) as Price);if('deepseek' in p){const scheduled=validateNewPrice(p,false) as SelectedPrice;if(!['peak','offpeak'].includes(String(body.tariffPeriod)))throw new Error('Supplier tariff period evidence required for scheduled reconciliation');integer(body.providerChargeMicros);p={...p,...scheduled.deepseek[body.tariffPeriod as 'peak'|'offpeak']};}if(responseModel!==row.model||p.model!==row.model)throw new Error('Model mismatch');if(usage.prompt_tokens>p.maxInputTokens||usage.completion_tokens>p.maxOutputTokens)throw new Error('Usage exceeds snapshot ceiling');actual=cost(p,usage.prompt_cache_hit_tokens,usage.prompt_cache_miss_tokens,usage.completion_tokens);amount=charge(p,actual);if('deepseek' in p&&amount!==body.providerChargeMicros)throw new Error('Supplier amount does not match evidenced tariff usage');if(amount>row.reserved_amount)throw new Error('Charge exceeds hold');}
 if(preview)return {amountMicros:amount,reservedMicros:row.reserved_amount,actualCostNanoCny:actual,pricingVersion:(JSON.parse(row.price_json) as Price).version};
 try{await db.prepare('INSERT INTO billing_reconciliations(id,reservation_id,actor_id,action,payload,evidence,reason,usage_json,response_id,actual_cost,charged_amount,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(key,id,actor,action,payload,evidence,reason,usage?JSON.stringify(usage):null,responseId,actual,amount,Date.now()).run();}catch(error){if(await replay())return;throw error;}
}
