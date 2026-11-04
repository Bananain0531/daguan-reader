// Original pricing metadata, authenticated HTTP routes, billing core and SQL only.
// Synthetic in-memory data; no provider, payment, deployment or real secret access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {startOriginalServiceFixture} from './native-original-service-fixture.mjs';
const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(appRoot,'test-results/pricing-original-ledger');fs.mkdirSync(out,{recursive:true});
const checks=[],scope='Original public pricing helper, Better Auth, billing HTTP routes, reserve/settle and SQLite triggers; synthetic in-memory data only';
const report=extra=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'RUNNING',scope,checks,...extra},null,2)+'\n');report({});
const checked=name=>{checks.push({name,status:'PASS'});console.log('PASS '+name);report({});};
const price={version:'SYNTHETIC-PRICE-V1',model:'synthetic-model',maxInputTokens:100,maxOutputTokens:3500,hit:1000,miss:2000,output:3000,conversionNumerator:1,conversionDenominator:1000};
const usage={prompt_cache_hit_tokens:2,prompt_cache_miss_tokens:3,prompt_tokens:5,completion_tokens:4,total_tokens:9};
let fixture,env,core,db;
try{
 fixture=await startOriginalServiceFixture({routeFactory:async context=>{env=context.env;db=context.db;core=await context.load('billing-index');env.BILLING_ENABLED='true';return{};}});
 const call=(route,body,cookie='')=>fetch(fixture.origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:fixture.origin,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error'});
 const cookie=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ');
 const signed=await call('/api/auth/sign-in/username',{username:fixture.adminUsername,password:fixture.adminPassword,rememberMe:false});assert.equal(signed.status,200);const adminCookie=cookie(signed),owner=fixture.snapshot().adminUserId;
 const state=()=>({wallets:fixture.snapshot().wallets,ledger:fixture.snapshot().ledgerRows,reservations:Number(db.prepare('SELECT count(*) AS n FROM billing_reservations').get().n),audit:fixture.snapshot().auditRows});
 const reserve=()=>core.reservePlatformAI({owner:'transight:'+owner,model:price.model,requestId:randomUUID(),maxOutputTokens:3500,requestBody:{}});
 const wallet=async()=>{const response=await call('/api/wallet',undefined,adminCookie);assert.equal(response.status,200);return response.json();};
 delete env.BILLING_PRICES_JSON;let before=state(),data=await wallet();assert.equal(data.pricing.status,'missing');assert.equal(data.pricingVersion,null);assert.deepEqual(data.pricing.models,[]);await assert.rejects(reserve(),error=>error.status===503&&error.code==='price_not_configured');assert.deepEqual(state(),before);
 checked('missing configured price publishes no defaults and genuine reserve fails closed without any ledger change');

 env.BILLING_PRICES_JSON=JSON.stringify([price,{...price,model:'synthetic-second'},{...price,model:'synthetic-third',version:'SYNTHETIC-PRICE-V2'}]);
 data=await wallet();assert.equal(data.pricing.status,'configured');assert.deepEqual(data.pricing.versions,['SYNTHETIC-PRICE-V1','SYNTHETIC-PRICE-V2']);assert.equal(data.pricingVersion,'SYNTHETIC-PRICE-V1, SYNTHETIC-PRICE-V2');
 const model=data.pricing.models[0];assert.deepEqual(model.supplierCnyPerMillionTokens,{cacheHit:{numerator:'1',denominator:'1'},cacheMiss:{numerator:'2',denominator:'1'},output:{numerator:'3',denominator:'1'}});assert.deepEqual(model.balanceCnyPerMillionTokens,model.supplierCnyPerMillionTokens);
 assert.equal(data.pricing.currency,'CNY');assert.equal(data.pricing.unit,'CNY_per_million_tokens');assert.equal(data.pricing.rounding,'ceil_request_total_to_micro_CNY');
 assert.deepEqual(Object.keys(data.pricing).sort(),['currency','models','rounding','status','unit','versions'].sort());assert.deepEqual(Object.keys(model).sort(),['version','model','maxInputTokens','maxOutputTokens','supplierCnyPerMillionTokens','balanceCnyPerMillionTokens'].sort());
 checked('real configured versions are deduplicated and nano-CNY/token maps exactly to CNY per million tokens');

 env.BILLING_PRICES_JSON=JSON.stringify([price]);before=state();let reservation=await reserve();assert.equal(db.prepare('SELECT reserved_amount FROM billing_reservations WHERE id=?').get(reservation.id).reserved_amount,10700);
 await core.settlePlatformAI(reservation,{usage,responseId:'SYNTHETIC-RESPONSE',responseModel:price.model});let settled=db.prepare('SELECT actual_cost,charged_amount,status FROM billing_reservations WHERE id=?').get(reservation.id);assert.equal(settled.actual_cost,20_000);assert.equal(settled.charged_amount,20);assert.equal(settled.status,'settled');assert.equal(state().ledger,before.ledger+1);assert.equal(state().wallets.find(row=>row.owner_id===owner).balance,before.wallets.find(row=>row.owner_id===owner).balance-20);
 checked('unchanged original settlement converts 20000 nano-CNY into 20 micro-CNY (CNY 0.000020) exactly once');

 env.BILLING_PRICES_JSON=JSON.stringify([{...price,conversionNumerator:3,conversionDenominator:2000}]);data=await wallet();assert.deepEqual(data.pricing.models[0].balanceCnyPerMillionTokens,{cacheHit:{numerator:'3',denominator:'2'},cacheMiss:{numerator:'3',denominator:'1'},output:{numerator:'9',denominator:'2'}});
 reservation=await reserve();await core.settlePlatformAI(reservation,{usage,responseModel:price.model});settled=db.prepare('SELECT actual_cost,charged_amount FROM billing_reservations WHERE id=?').get(reservation.id);assert.equal(settled.actual_cost,20000);assert.equal(settled.charged_amount,30);
 checked('non-parity conversion publishes exact rational balance rates and real SQL deducts 30 micro-CNY');

 env.BILLING_PRICES_JSON=JSON.stringify([{...price,hit:1,miss:2,output:1,conversionNumerator:1,conversionDenominator:3}]);data=await wallet();assert.deepEqual(data.pricing.models[0].balanceCnyPerMillionTokens.cacheHit,{numerator:'1',denominator:'3'});
 reservation=await reserve();await core.settlePlatformAI(reservation,{usage:{prompt_cache_hit_tokens:1,prompt_cache_miss_tokens:0,prompt_tokens:1,completion_tokens:1,total_tokens:2},responseModel:price.model});settled=db.prepare('SELECT actual_cost,charged_amount FROM billing_reservations WHERE id=?').get(reservation.id);assert.equal(settled.actual_cost,2);assert.equal(settled.charged_amount,1);
 checked('repeating rates remain exact fractions; rounding applies to total request cost rather than token categories');

 const invalids=[{raw:'[]',status:'missing'},{raw:' ',status:'missing'},{raw:'{bad',status:'invalid'},{raw:'null',status:'invalid'},{raw:'{}',status:'invalid'},{raw:JSON.stringify([price,price]),status:'invalid'},...[{hit:0.1},{miss:-1},{hit:Number.MAX_SAFE_INTEGER+1},{conversionNumerator:0},{conversionDenominator:0},{output:0},{maxInputTokens:Number.MAX_SAFE_INTEGER,miss:2},{model:''}].map(change=>({raw:JSON.stringify([{...price,...change}]),status:'invalid'}))];
 for(const invalid of invalids){env.BILLING_PRICES_JSON=invalid.raw;before=state();data=await wallet();assert.equal(data.pricing.status,invalid.status);assert.deepEqual(data.pricing.models,[]);assert.equal(data.pricingVersion,null);await assert.rejects(reserve(),error=>error.status===503&&error.code==='price_not_configured');assert.deepEqual(state(),before);}
 checked('invalid JSON, duplicate models, bad units/limits and empty prices never publish rates or mutate real reserve state');

 env.BILLING_ENABLED='false';env.BILLING_PRICES_JSON=JSON.stringify([price]);data=await wallet();assert.equal(data.pricing.status,'configured');assert.equal(data.billingEnabled,false);before=state();assert.equal(await reserve(),null);assert.deepEqual(state(),before);env.BILLING_ENABLED='true';
 checked('price configuration and billing-enabled switch remain independent without activating real billing');

 const extraMarker='SYNTHETIC-EXTRA-CONFIG-SECRET-'+randomUUID(),envMarker='SYNTHETIC-ENV-KEY-'+randomUUID();env.DEEPSEEK_API_KEY=envMarker;
 env.BILLING_PRICES_JSON=JSON.stringify([{...price,apiKey:extraMarker,headers:{Authorization:extraMarker},privateNote:extraMarker}]);
 reservation=await reserve();await core.failPlatformAI(reservation,{sent:true,definitiveNoUsage:false,reason:'synthetic transparency unknown usage'});
 const stored=db.prepare('SELECT price_json,status FROM billing_reservations WHERE id=?').get(reservation.id);assert.ok(stored.price_json.includes(extraMarker));assert.equal(stored.status,'pending');
 for(const route of ['/api/wallet',`/api/admin/accounts/${owner}/usage`,'/api/admin/reconciliations']){const response=await call(route,undefined,adminCookie);assert.equal(response.status,200);const text=await response.text();assert.ok(!text.includes(extraMarker));assert.ok(!text.includes(envMarker));assert.ok(!text.includes('apiKey'));assert.ok(!text.includes('Authorization'));}
 assert.equal(db.prepare('SELECT price_json FROM billing_reservations WHERE id=?').get(reservation.id).price_json,stored.price_json);assert.equal(db.prepare('SELECT status FROM billing_reservations WHERE id=?').get(reservation.id).status,'pending');
 checked('public tariff and historical read responses whitelist fields without leaking extra config or env keys; stored unknown hold is unchanged');

 const signup=await call('/api/auth/sign-up/username',{username:'pricing_reader_'+randomUUID().replaceAll('-','').slice(0,8),password:fixture.adminPassword,rememberMe:false});assert.equal(signup.status,200);const ordinaryCookie=cookie(signup);
 assert.equal((await call('/api/wallet')).status,401);assert.equal((await call('/api/wallet',undefined,ordinaryCookie)).status,200);assert.equal((await call(`/api/admin/accounts/${owner}/usage`,undefined,ordinaryCookie)).status,403);assert.equal((await call('/api/admin/reconciliations',undefined,ordinaryCookie)).status,403);
 checked('ordinary users can read public wallet prices while original admin and unauthenticated permission checks remain intact');
 report({status:'PASS',checks,realPayment:false,realUserDatabase:false,providerCalls:0,storedLedgerRows:state().ledger});console.log('PASS original pricing transparency: '+checks.length+' checks');
}catch(error){report({status:'FAIL',error:error instanceof Error?error.message:String(error)});throw error;}
finally{if(fixture)await fixture.close();}
