import {env} from 'cloudflare:workers';
import {readerAccount} from '@/lib/account-user';
import {adminAppAccountOperation, isIndependentApp} from '@/lib/account-lifecycle';
import {isBillingAdmin,publicBillingPricing,publicBillingPriceSnapshot} from '@/lib/billing';
import {quoteRecharge} from './recharge';
import {reconcile} from './reconciliation';

function db() {
  if (!env.DB) throw new Error('database unavailable');
  return env.DB;
}
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const MAX_AMOUNT_MICROS=1_000_000_000_000;
const ADMIN_PAGE_SIZE=25;

const quotaError=(error:string,errorCode:string,status:number)=>json({error,errorCode},status);
const validAmount=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0&&value<=MAX_AMOUNT_MICROS;
const validAccountId=(value:string)=>/^[a-zA-Z0-9_:-]{1,160}$/.test(value);
const rows=async(sql:string,...args:unknown[])=>(await db().prepare(sql).bind(...args).all()).results;

async function usageRows(sql:string,...args:unknown[]) {
  return (await rows(sql,...args)).map(row=>{
    let price=null;
    try {price=publicBillingPriceSnapshot(JSON.parse(String(row.price_json)));} catch {/* Keep an unreadable snapshot private. */}
    return {...row,price_json:price?JSON.stringify(price):null};
  });
}
async function balance(id:string) {
  const wallet=await db().prepare('SELECT balance,reserved FROM billing_wallets WHERE owner_id=?')
    .bind(id).first<{balance:number;reserved:number}>();
  const balanceMicros=wallet?.balance??0,heldMicros=wallet?.reserved??0;
  return {balanceMicros,heldMicros,availableMicros:balanceMicros-heldMicros};
}
async function wallet(id:string,app:boolean) {
  const pricing=publicBillingPricing();
  return {
    currency:'CNY',
    ...await balance(id),
    billingEnabled:env.BILLING_ENABLED==='true',
    pricingVersion:pricing.versions.length?pricing.versions.join(', '):null,
    pricing,
    recentUsage:await usageRows('SELECT * FROM billing_reservations WHERE owner_id=? ORDER BY created_at DESC LIMIT 50',id),
    recharges:await rows('SELECT * FROM billing_topups WHERE owner_id=? ORDER BY created_at DESC LIMIT 50',id),
    recentLedger:await rows('SELECT * FROM billing_ledger WHERE owner_id=? ORDER BY created_at DESC LIMIT 50',id),
    ...(!app?{recharge:{qrUrl:env.BILLING_RECHARGE_QR_URL||null,instructions:env.BILLING_RECHARGE_INSTRUCTIONS||'Contact administrator for payment verification.',manualReview:true}}:{}),
  };
}
async function accountPage(params:URLSearchParams) {
  const entries=Array.from(params.keys());
  const query=params.get('q')??'',rawPage=params.get('page')??'1';
  if (entries.some(key=>key!=='q'&&key!=='page')||new Set(entries).size!==entries.length||
    query.length>80||/[\u0000-\u001f\u007f-\u009f]/.test(query)||!/^[1-9]\d{0,5}$/.test(rawPage)) {
    return quotaError('搜索或页码格式无效。','invalid_account_query',400);
  }
  const page=Number(rawPage),search=query.trim();
  // instr treats every character as literal, including LIKE wildcards.
  const filter=search?" WHERE instr(lower(COALESCE(u.username,'')),lower(?))>0 OR instr(lower(COALESCE(u.name,'')),lower(?))>0":'';
  const args=search?[search,search]:[];
  const count=await db().prepare('SELECT COUNT(*) AS total FROM transight_auth_users u'+filter).bind(...args).first<{total:number}>();
  const accountRows=await rows(
    'SELECT u.id,u.username,u.name,COALESCE(w.balance,0) AS balanceMicros,COALESCE(w.reserved,0) AS heldMicros,'+
    "COALESCE(w.balance-w.reserved,0) AS availableMicros,COALESCE(s.status,'active') AS status,l.last_login_at AS lastLoginAt,"+
    'EXISTS(SELECT 1 FROM billing_admin_roles WHERE user_id=u.id) AS isAdmin,'+
    "EXISTS(SELECT 1 FROM transight_auth_accounts WHERE user_id=u.id AND provider_id='credential') AS hasPassword "+
    'FROM transight_auth_users u LEFT JOIN billing_wallets w ON w.owner_id=u.id '+
    'LEFT JOIN transight_app_account_state s ON s.user_id=u.id LEFT JOIN transight_app_login_activity l ON l.user_id=u.id'+
    filter+' ORDER BY u.username IS NULL,u.username COLLATE NOCASE,u.id LIMIT ? OFFSET ?',...args,ADMIN_PAGE_SIZE,(page-1)*ADMIN_PAGE_SIZE);
  const accounts=accountRows.map(({hasPassword,isAdmin,...row})=>({
    ...row,isAdmin:Boolean(isAdmin),
    canResetPassword:Boolean(hasPassword&&row.username&&!isAdmin&&row.status!=='closing'&&row.status!=='closed'),
  }));
  return json({accountManagement:true,accounts,page,pageSize:ADMIN_PAGE_SIZE,total:count?.total??0});
}
async function submitRecharge(owner:string,body:Record<string,unknown>,key:string,now:number) {
  const amount=body.amountMicros;
  if (!validAmount(amount)) return json({error:'Invalid amount'},400);
  const reference=typeof body.reference==='string'?body.reference.trim().slice(0,200):'';
  if (!reference) return json({error:'Payment reference required'},400);
  const database=db();
  await database.prepare('INSERT OR IGNORE INTO billing_wallets(owner_id,updated_at) VALUES (?,?)').bind(owner,now).run();
  const find=()=>database.prepare('SELECT * FROM billing_topups WHERE owner_id=? AND idempotency_key=?').bind(owner,key).first();
  const matches=(row:Record<string,unknown>)=>Number(row.amount)===amount&&row.payment_reference===reference;
  const prior=await find();
  if (prior) return matches(prior)?json(prior):json({error:'Idempotency conflict'},409);
  let quote:ReturnType<typeof quoteRecharge>;
  try {quote=quoteRecharge(amount);} catch {return json({error:'Invalid amount: use positive CNY cents, up to 1000000 CNY'},400);}
  const id=crypto.randomUUID();
  try {
    await database.prepare("INSERT INTO billing_topups(id,owner_id,idempotency_key,amount,fee_policy_version,fee_basis_points,fee_amount,net_amount,status,payment_reference,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'pending',?,?,?)")
      .bind(id,owner,key,amount,quote.fee_policy_version,quote.fee_basis_points,quote.fee_amount,quote.net_amount,reference,now,now).run();
  } catch {
    const replay=await find();
    return replay&&matches(replay)?json(replay):json({error:'Recharge conflict'},409);
  }
  return json(await database.prepare('SELECT * FROM billing_topups WHERE id=?').bind(id).first(),201);
}
async function applyOperation(owner:string,target:string,action:string,body:Record<string,unknown>,key:string,now:number,app:boolean) {
  const amount=body.amountMicros;
  const reason=typeof body.reason==='string'?body.reason.trim():'';
  const change=action==='credit'||action==='revoke';
  const error=(english:string,chinese:string,code:string,status:number)=>app?quotaError(chinese,code,status):json({error:english},status);
  if (!reason||reason.length>1000) return error('Reason required','请填写操作原因（最多 1000 字）。','invalid_reason',400);
  if (change&&!validAmount(amount)) return error('Invalid amount','请输入有效的正数金额。','invalid_amount',400);
  const database=db();
  if (app&&change) {
    if (!validAccountId(target)) return quotaError('用户账号无效。','invalid_account',400);
    const account=await database.prepare('SELECT id FROM transight_auth_users WHERE id=?').bind(target).first();
    if (!account) return quotaError('未找到该用户。','account_not_found',404);
  }
  const paymentReference=app&&change?null:body.paymentReference??null;
  const payload=JSON.stringify({actor:owner,target,action,amount:amount??null,reason,paymentReference});
  const find=()=>database.prepare('SELECT details_json FROM billing_audit WHERE id=?').bind('operation:'+key).first<{details_json:string}>();
  const success=async()=>json(app&&change?{ok:true,...await balance(target)}:{ok:true});
  const conflict=()=>error('Idempotency conflict','此操作编号已被使用，请刷新后重试。','operation_conflict',409);
  const prior=await find();
  if (prior) return prior.details_json===payload?success():conflict();

  try {
    if (action==='revoke') {
      await database.prepare('INSERT INTO billing_admin_revocations(id,actor_id,target_id,amount,reason,payload,created_at) VALUES (?,?,?,?,?,?,?)')
        .bind(key,owner,target,amount,reason,payload,now).run();
    } else {
      await database.prepare('INSERT INTO billing_admin_operations(id,actor_id,target_id,action,amount,reason,payment_reference,payload,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(key,owner,target,action,amount??null,reason,paymentReference,payload,now).run();
    }
  } catch (failure) {
    const replay=await find();
    if (replay) return replay.details_json===payload?success():conflict();
    if (app&&String(failure).includes('account_closed')) return quotaError('该账号已注销或正在注销。','account_closed',409);
    if (action==='revoke'&&failure instanceof Error&&failure.message.includes('insufficient_available_balance')) {
      return quotaError('可用额度不足，请刷新后重新填写金额。','insufficient_available_balance',409);
    }
    return error('Operation conflict','操作未完成，请刷新后重试。','operation_conflict',409);
  }
  return success();
}

export async function billingRoute(request:Request) {
  const app=isIndependentApp();
  const error=(english:string,chinese:string,code:string,status:number)=>app?quotaError(chinese,code,status):json({error:english},status);
  try {
    const user=await readerAccount();
    if (!user||user.provider!=='transight') return error('Authentication required','请先登录。','authentication_required',401);
    if (!user.id.startsWith('transight:')||!user.id.slice(10)) return error('Invalid identity','登录状态无效，请重新登录。','invalid_identity',401);
    const owner=user.id.slice(10),url=new URL(request.url),path=url.pathname;
    if (path.startsWith('/api/admin/')&&!await isBillingAdmin(owner)) return error('Forbidden','没有管理员权限。','forbidden',403);
    if (app&&(path==='/api/wallet/recharge-preview'||path==='/api/wallet/recharges')) {
      return quotaError('额度由管理员发放。','recharge_closed',410);
    }

    if (request.method==='GET') {
      if (path==='/api/admin/reconciliations') return json({reservations:await usageRows("SELECT * FROM billing_reservations WHERE status='pending' AND substr(reason,1,14)='usage_unknown:' ORDER BY created_at LIMIT 500")});
      if (path==='/api/wallet/recharge-preview') {
        try {
          const params=Array.from(url.searchParams.entries());
          if (params.length!==1||params[0][0]!=='amountMicros'||!/^[1-9]\d*$/.test(params[0][1])) throw Error();
          const amount=Number(params[0][1]);
          return json({amount,...quoteRecharge(amount)});
        } catch {return json({error:'Invalid amount: use positive CNY cents, up to 1000000 CNY'},400);}
      }
      if (path==='/api/wallet') return json(await wallet(owner,app));
      if (path==='/api/admin/accounts') {
        if (app) return await accountPage(url.searchParams);
        return json({
          accounts:await rows('SELECT u.id,u.username,u.name,COALESCE(w.balance,0) AS balanceMicros,COALESCE(w.reserved,0) AS heldMicros FROM transight_auth_users u LEFT JOIN billing_wallets w ON w.owner_id=u.id LIMIT 500'),
          recharges:await rows('SELECT * FROM billing_topups ORDER BY created_at DESC LIMIT 500'),
        });
      }
      const match=path.match(/^\/api\/admin\/accounts\/([^/]+)\/usage$/);
      if (match) {
        const target=decodeURIComponent(match[1]);
        const details=await wallet(target,app);
        if (!app) return json(details);
        const accountEvents=await rows(
          'SELECT o.id,o.action,o.created_at AS createdAt,u.username AS actorName '+
          'FROM transight_app_account_operations o JOIN transight_auth_users u ON u.id=o.actor_id '+
          'WHERE o.target_id=? ORDER BY o.created_at DESC,o.id LIMIT 50',target);
        return json({...details,accountEvents});
      }
    }
    if (request.method!=='POST') return error('Not found','找不到此功能。','not_found',404);
    if (request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site') return error('Invalid origin','请求来源无效。','invalid_origin',403);
    if (!request.headers.get('content-type')?.startsWith('application/json')) return error('JSON required','请求格式无效。','invalid_body',415);
    const raw=await request.text();
    if (raw.length>8000) return error('Body too large','请求内容过长。','body_too_large',413);
    let body:Record<string,unknown>;
    try {body=JSON.parse(raw);} catch {return error('Invalid body','请求格式无效。','invalid_body',400);}
    if (!body||typeof body!=='object'||Array.isArray(body)) return error('Invalid body','请求格式无效。','invalid_body',400);

    const reconciliation=path.match(/^\/api\/admin\/reconciliations\/([^/]+)\/(settle|release|preview)$/);
    if (reconciliation) {
      const result=await reconcile(owner,decodeURIComponent(reconciliation[1]),reconciliation[2],body);
      return json(result||{ok:true});
    }
    const key=body.idempotencyKey;
    if (typeof key!=='string'||! /^[a-zA-Z0-9:_-]{8,120}$/.test(key)) return error('Invalid idempotency key','操作编号无效，请重试。','invalid_operation_id',400);
    const now=Date.now();
    if (path==='/api/wallet/recharges') return await submitRecharge(owner,body,key,now);
    const accountAction=path.match(/^\/api\/admin\/accounts\/([^/]+)\/(reset-password|close)$/);
    if (app&&accountAction) {
      const target=decodeURIComponent(accountAction[1]);
      if (!validAccountId(target)) return quotaError('用户账号无效。','invalid_account',400);
      return await adminAppAccountOperation(owner,target,accountAction[2]==='close'?'close':'reset_password',body,key);
    }
    const change=path.match(/^\/api\/admin\/accounts\/([^/]+)\/(credit|revoke)$/);
    const review=path.match(/^\/api\/admin\/recharges\/([^/]+)\/(approve|reject)$/);
    const operation=change||review;
    if (!operation||operation[2]==='revoke'&&!app) return error('Not found','找不到此功能。','not_found',404);
    return await applyOperation(owner,decodeURIComponent(operation[1]),operation[2],body,key,now,app);
  } catch {
    return error('Operation failed or conflicts with existing state','操作未完成，请稍后重试。','operation_failed',409);
  }
}
