import {env} from 'cloudflare:workers';
import {AnalysisError} from '../analysis-material';
import {charge,cost,integer,readUsage,validatePrice,type Price} from './money';
import {selectNewPrice,reservationPrice,unambiguousSettlement,type SelectedPrice,validateNewPrice} from './pricing';
export type Reservation={id:string;owner:string};
export class BillingError extends AnalysisError {constructor(message:string,status=503,public code='billing_unavailable'){super(message,status);}}
type Row={id:string;owner_id:string;status:string;price_json:string;reserved_amount:number;model:string;request_id:string};
function config(){return env as typeof env & {BILLING_ENABLED?:string;BILLING_PRICES_JSON?:string};}
export type PublicPriceRate={numerator:string;denominator:string};
type PublicPriceRates={cacheHit:PublicPriceRate;cacheMiss:PublicPriceRate;output:PublicPriceRate};
export type PublicBillingPricing={status:'configured'|'missing'|'invalid';currency:'CNY';unit:'CNY_per_million_tokens';rounding:'ceil_request_total_to_micro_CNY';versions:string[];models:{version:string;model:string;maxInputTokens:number;maxOutputTokens:number;supplierCnyPerMillionTokens:PublicPriceRates;balanceCnyPerMillionTokens:PublicPriceRates;period:'peak'|'offpeak';validUntil:string;peakSupplierCnyPerMillionTokens:PublicPriceRates;offpeakSupplierCnyPerMillionTokens:PublicPriceRates}[]};
function publicRatio(numerator:bigint,denominator:bigint):PublicPriceRate{let a=numerator,b=denominator;while(b){const remainder=a%b;a=b;b=remainder;}return{numerator:(numerator/a).toString(),denominator:(denominator/a).toString()};}
/** A read-only allowlist for historical snapshots returned by billing routes. */
export function publicBillingPriceSnapshot(value:unknown):(Price&{settlementRequiresTariffEvidence?:true})|null{try{const p=validatePrice(value as Price);return{version:p.version,model:p.model,maxInputTokens:p.maxInputTokens,maxOutputTokens:p.maxOutputTokens,hit:p.hit,miss:p.miss,output:p.output,conversionNumerator:p.conversionNumerator,conversionDenominator:p.conversionDenominator,...('deepseek' in p?(validateNewPrice(p,false),{settlementRequiresTariffEvidence:true as const}):{})};}catch{return null;}}
/** Read-only public tariff metadata. Never expose the env or spread a price:
 * validatePrice deliberately preserves unknown properties on its input.
 * Supplier nano-CNY/token -> CNY/million = rate/1000.
 * Balance CNY/million = rate * conversionNumerator/conversionDenominator.
 * The actual request still rounds its total charge up to one micro-CNY.
 */
export function publicBillingPricing():PublicBillingPricing{
 const base={currency:'CNY' as const,unit:'CNY_per_million_tokens' as const,rounding:'ceil_request_total_to_micro_CNY' as const,versions:[] as string[],models:[] as PublicBillingPricing['models']};
 const raw=config().BILLING_PRICES_JSON;if(raw===undefined||raw==='')return{...base,status:'missing'};
 try{
  if(typeof raw!=='string')throw new Error();if(!raw.trim())return{...base,status:'missing'};
  const parsed:unknown=JSON.parse(raw);if(!Array.isArray(parsed))throw new Error();if(!parsed.length)return{...base,status:'missing'};
  const seen=new Set<string>();const models:PublicBillingPricing['models']=parsed.map(value=>{
   const p=selectNewPrice(value);if(seen.has(p.model))throw new Error();seen.add(p.model);
   const supplier=(rate:number)=>publicRatio(BigInt(rate),BigInt(1000)),balance=(rate:number)=>publicRatio(BigInt(rate)*BigInt(p.conversionNumerator),BigInt(p.conversionDenominator));
   const rateSet=(r:{hit:number;miss:number;output:number})=>({cacheHit:supplier(r.hit),cacheMiss:supplier(r.miss),output:supplier(r.output)});
   return{version:p.version,model:p.model,maxInputTokens:p.maxInputTokens,maxOutputTokens:p.maxOutputTokens,period:p.selection.period,validUntil:p.deepseek.validUntil,peakSupplierCnyPerMillionTokens:rateSet(p.deepseek.peak),offpeakSupplierCnyPerMillionTokens:rateSet(p.deepseek.offpeak),supplierCnyPerMillionTokens:{cacheHit:supplier(p.hit),cacheMiss:supplier(p.miss),output:supplier(p.output)},balanceCnyPerMillionTokens:{cacheHit:balance(p.hit),cacheMiss:balance(p.miss),output:balance(p.output)}};
  });return{...base,status:'configured',versions:[...new Set(models.map(model=>model.version))],models};
 }catch{return{...base,status:'invalid'};}
}
function db(){if(!env.DB)throw new BillingError('Billing database unavailable');return env.DB;}
// Only call with a server-authenticated account identity, never a request body owner.
export function billingOwner(owner:string){const id=owner.startsWith('transight:')?owner.slice(10):owner;if(!id||id.includes(':')||id.length>128)throw new BillingError('Account identity required',401,'account_required');return id;}
export async function isBillingAdmin(userId:string){return Boolean(await db().prepare('SELECT user_id FROM billing_admin_roles WHERE user_id=?').bind(billingOwner(userId)).first());}
export async function reservePlatformAI(input:{owner:string;model:string;requestId:string;maxOutputTokens:number;requestBody:unknown}):Promise<Reservation|null>{
 if(config().BILLING_ENABLED!=='true')return null;
 const owner=billingOwner(input.owner);
 let p:SelectedPrice;
 try {const prices=JSON.parse(config().BILLING_PRICES_JSON||'[]') as Price[];if(!Array.isArray(prices))throw new Error();const matches=prices.filter(p=>p.model===input.model);if(matches.length!==1)throw new Error();p=selectNewPrice(matches[0]);integer(input.maxOutputTokens);if(!input.maxOutputTokens||input.maxOutputTokens>p.maxOutputTokens)throw new Error();}catch{throw new BillingError('Billing model price or token ceiling not configured',503,'price_not_configured');}
 if(!input.requestId||input.requestId.length>200)throw new BillingError('Request identity required',400,'request_id_required');
 const upper=reservationPrice(p);const amount=charge(upper,cost({...upper,miss:Math.max(upper.hit,upper.miss)},0,p.maxInputTokens,input.maxOutputTokens));
 const snapshot={...p,maxOutputTokens:input.maxOutputTokens};
 const id=crypto.randomUUID(),now=Date.now();
 try{
 await db().prepare('INSERT OR IGNORE INTO billing_wallets(owner_id,updated_at) VALUES (?,?)').bind(owner,now).run();
 await db().prepare("INSERT INTO billing_reservations(id,owner_id,request_id,model,price_json,reserved_amount,status,created_at,updated_at) VALUES (?,?,?,?,?,?,'pending',?,?)").bind(id,owner,input.requestId,input.model,JSON.stringify(snapshot),amount,now,now).run();
 }catch(error){const existing=await db().prepare('SELECT id FROM billing_reservations WHERE owner_id=? AND request_id=?').bind(owner,input.requestId).first();if(existing)throw new BillingError('Request identity already used',409,'request_replay');if(String(error).includes('insufficient_balance'))throw new BillingError('Insufficient wallet balance',402,'insufficient_balance');if(String(error).includes('account_inactive'))throw new BillingError('账号状态已变化，请重新登录。',401,'account_inactive');throw new BillingError('Billing reservation unavailable');}
 return {id,owner};
}
async function row(r:Reservation){const v=await db().prepare('SELECT * FROM billing_reservations WHERE id=? AND owner_id=?').bind(r.id,billingOwner(r.owner)).first<Row>();if(!v)throw new BillingError('Reservation not found',404,'reservation_not_found');return v;}
export async function settlePlatformAI(r:Reservation|null,input:{usage:unknown;responseId?:string;responseModel?:string}):Promise<void>{
 if(!r)return;const v=await row(r);if(v.status==='settled')return;if(v.status!=='pending')throw new BillingError('Reservation already released',409,'reservation_final');const u=readUsage(input.usage);if(!u){await markPending(r,'usage_unknown: provider usage missing or invalid');throw new BillingError('Provider usage unavailable; reservation pending',502,'usage_pending');}
 if(input.responseModel&&input.responseModel!==v.model)throw new BillingError('Provider model differs from price snapshot',502,'usage_pending');
 const p=JSON.parse(v.price_json) as Price;
 if(!unambiguousSettlement(p)){await db().prepare("UPDATE billing_reservations SET reason=?,usage_json=?,response_id=?,updated_at=? WHERE id=? AND owner_id=? AND status='pending'").bind('usage_unknown: tariff_window_ambiguous; manual supplier evidence required',JSON.stringify({...input.usage as object,response_model:input.responseModel||null}),input.responseId||null,Date.now(),r.id,v.owner_id).run();throw new BillingError('Tariff window changed; reservation pending reconciliation',502,'usage_pending');}
 const actual=cost(p,u.hit,u.miss,u.output),amount=charge(p,actual);
 if(u.hit+u.miss>p.maxInputTokens||u.output>p.maxOutputTokens||amount>v.reserved_amount)throw new BillingError('Usage exceeds reservation; reconciliation required',502,'usage_pending');
 await db().prepare("UPDATE billing_reservations SET status='settled',usage_json=?,response_id=?,actual_cost=?,charged_amount=?,updated_at=? WHERE id=? AND owner_id=? AND status='pending'").bind(JSON.stringify(input.usage),input.responseId||null,actual,amount,Date.now(),r.id,v.owner_id).run();
 const final=await row(r);if(final.status!=='settled')throw new BillingError('Reservation state conflict',409,'reservation_final');
}
async function markPending(r:Reservation,reason:string){await db().prepare("UPDATE billing_reservations SET reason=?,updated_at=? WHERE id=? AND owner_id=? AND status='pending'").bind(reason.slice(0,500),Date.now(),r.id,billingOwner(r.owner)).run();}
export async function failPlatformAI(r:Reservation|null,input:{sent:boolean;definitiveNoUsage:boolean;reason:string}):Promise<void>{
 if(!r)return;if(input.sent&&!input.definitiveNoUsage){await markPending(r,'usage_unknown: '+input.reason);return;}
 await db().prepare("UPDATE billing_reservations SET status='released',reason=?,updated_at=? WHERE id=? AND owner_id=? AND status='pending'").bind(input.reason.slice(0,500),Date.now(),r.id,billingOwner(r.owner)).run();
}

