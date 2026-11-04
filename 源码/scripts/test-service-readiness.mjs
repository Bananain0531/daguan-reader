import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {validateServiceConfig,originalPriceValidator,validServiceOrigin} from './service-readiness.mjs';
const validatePrice = await originalPriceValidator(undefined,{now:Date.parse('2026-11-03T02:00:00Z')});
const options = {validatePrice};
const fixture = {AUTH_MODE:'transight',AUTH_ORIGIN:'https://account.transight-reader.org',TRANSIGHT_ACCOUNT_ORIGIN:'https://account.transight-reader.org',AUTH_SECRET:'synthetic-auth-only-'.repeat(3),AI_CONFIG_SECRET:'synthetic-config-only-'.repeat(3),databaseBinding:'DB',DEEPSEEK_API_KEY:'synthetic-key-not-a-real-provider-key',DEEPSEEK_MODEL:'deepseek-flash',BILLING_ENABLED:'false',BILLING_PRICES_JSON:'[]'};
const review = value => validateServiceConfig({...fixture,...value},options);
let checks = 0;
const check = (name,fn) => {fn();checks++;console.log(`PASS ${name}`);};
check('configuration success never claims live readiness',()=>{const r=review({});assert.equal(r.configurationValid,true);assert.equal(r.operationallyVerified,false);assert.ok(r.unverified.includes('original_administrator_role'));});
check('exact production origins and placeholders',()=>{for(const u of ['http://account.transight-reader.org','https://localhost','https://127.0.0.1','https://service.example.invalid','https://example.com','https://user:secret@account.transight-reader.org','https://account.transight-reader.org/','https://account.transight-reader.org?x'])assert.equal(validServiceOrigin(u),false);assert.equal(validServiceOrigin('http://127.0.0.1:5173',true),true);assert.equal(validServiceOrigin('http://localhost:5173',true),false);});
check('original account origin parity and original DB binding',()=>{assert.equal(review({TRANSIGHT_ACCOUNT_ORIGIN:'https://other.transight-reader.org'}).configurationValid,false);assert.equal(review({databaseBinding:'wallet2'}).configurationValid,false);assert.equal(review({AUTH_MODE:'chatgpt'}).configurationValid,false);});
check('secrets are required and never returned',()=>{const r=review({AUTH_SECRET:'short',AI_CONFIG_SECRET:'short',DEEPSEEK_API_KEY:'bad\nkey'});assert.equal(r.configurationValid,false);assert.ok(!JSON.stringify(r).includes('synthetic'));assert.ok(!JSON.stringify(r).includes('bad\\nkey'));});
const price=JSON.parse(fs.readFileSync(new URL('./deepseek-prices.public.example.json',import.meta.url),'utf8'))[0];
const paid={BILLING_ENABLED:'true',BILLING_PRICES_JSON:JSON.stringify([price]),BILLING_RECHARGE_QR_URL:'/payment-qr-a84373c7d7055e0c.jpg',BILLING_RECHARGE_INSTRUCTIONS:'Synthetic manual review only'};
check('billing requires matching original validated price',()=>{assert.equal(review(paid).configurationValid,true);for(const p of [{...price,conversionDenominator:0},{...price,maxInputTokens:0},{...price,output:0},{...price,model:'other'},{...price,hit:1.5}])assert.equal(review({...paid,BILLING_PRICES_JSON:JSON.stringify([p])}).configurationValid,false);assert.equal(review({...paid,BILLING_PRICES_JSON:JSON.stringify([price,price])}).configurationValid,false);});
check('new billing requires reviewed schedule and cost parity; disabled historical prices remain readable',()=>{
 const legacy={...price};delete legacy.deepseek;
 assert.equal(review({...paid,BILLING_PRICES_JSON:JSON.stringify([legacy])}).configurationValid,false);
 assert.equal(review({BILLING_PRICES_JSON:JSON.stringify([legacy])}).configurationValid,true);
 for(const modify of [p=>p.conversionDenominator=1,p=>delete p.deepseek,p=>p.deepseek.validUntil='2026-11-03T00:00:00Z',p=>p.deepseek.calendar.validUntil='2025-12-31',p=>p.deepseek.calendar.validFrom='2026-06-01',p=>p.deepseek.calendar.holidays=[],p=>p.deepseek.calendar.version='unverified',p=>p.deepseek.sourceUrl='',p=>p.deepseek.offpeak.miss=2000]){
  const p=structuredClone(price);modify(p);assert.equal(review({...paid,BILLING_PRICES_JSON:JSON.stringify([p])}).configurationValid,false);
 }
});
for(const [label,instant] of [['weekday peak','2026-11-03T02:00:00Z'],['weekday lunch offpeak','2026-11-03T04:00:00Z'],['holiday offpeak','2026-10-01T02:00:00Z'],['adjusted Saturday offpeak','2026-10-10T02:00:00Z']]) {
 const p=structuredClone(price);p.deepseek.validFrom='2026-01-01T00:00:00Z';p.deepseek.validUntil='2027-01-01T00:00:00Z';
 const validator=await originalPriceValidator(undefined,{now:Date.parse(instant)});
 check(`configuration accepts covered ${label}`,()=>assert.equal(validateServiceConfig({...fixture,...paid,BILLING_PRICES_JSON:JSON.stringify([p])},{validatePrice:validator}).configurationValid,true));
}
const uncoveredValidator=await originalPriceValidator(undefined,{now:Date.parse('2027-01-04T02:00:00Z')});
check('unknown calendar year fails closed',()=>{const p=structuredClone(price);p.deepseek.validUntil='2028-01-01T00:00:00Z';assert.equal(validateServiceConfig({...fixture,...paid,BILLING_PRICES_JSON:JSON.stringify([p])},{validatePrice:uncoveredValidator}).configurationValid,false);});
check('disabled is explicit and no invented price supplied',()=>{for(const v of [undefined,'TRUE',true,''])assert.equal(review({BILLING_ENABLED:v}).configurationValid,false);assert.equal(review({BILLING_PRICES_JSON:'{}'}).configurationValid,false);});
check('QR public image path only',()=>{for(const u of ['https://foreign.org/qr.jpg','//foreign.org/qr.jpg','/../qr.jpg','/qr.svg','/qr.jpg?x'])assert.equal(review({...paid,BILLING_RECHARGE_QR_URL:u}).configurationValid,false);});
check('update configuration is optional but complete when provided',()=>{assert.equal(review({TRANSIGHT_UPDATE_PUBLIC_KEY:Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a','hex').toString('base64')}).configurationValid,false);assert.equal(review({TRANSIGHT_UPDATE_PUBLIC_KEY:Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a','hex').toString('base64'),TRANSIGHT_UPDATE_MANIFEST_URL:'https://updates.transight-reader.org/manifest.json',TRANSIGHT_UPDATE_RELEASE_ORIGIN:'https://releases.transight-reader.org'}).configurationValid,true);});
check('reject arrays and prototype-bearing objects',()=>{for(const input of [[],null,Object.create({}),JSON.parse('{"__proto__":{}}')])assert.equal(validateServiceConfig(input,options).configurationValid,false);});
const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'transight-readiness-synthetic-'));
const script=fileURLToPath(new URL('./service-readiness.mjs',import.meta.url));
try {
 check('CLI is read-only, redacts values and requires explicit config',()=>{const config=path.join(sandbox,'config.json');fs.writeFileSync(config,JSON.stringify(fixture));const before=fs.readFileSync(config);const run=spawnSync(process.execPath,[script,'--config',config],{encoding:'utf8'});assert.equal(run.status,0,run.stderr);assert.equal(JSON.parse(run.stdout).operationallyVerified,false);assert.ok(!run.stdout.includes(fixture.AUTH_SECRET));assert.deepEqual(fs.readFileSync(config),before);assert.deepEqual(fs.readdirSync(sandbox),['config.json']);assert.equal(spawnSync(process.execPath,[script],{encoding:'utf8'}).status,2);assert.equal(spawnSync(process.execPath,[script,'--apply',config],{encoding:'utf8'}).status,1);});
 check('CLI rejects oversized and prototype-key JSON without echo',()=>{const config=path.join(sandbox,'invalid.json');for(const content of ['{"constructor":"PRIVATE_SENTINEL"}',JSON.stringify({secret:'PRIVATE_SENTINEL'.repeat(6000)})]){fs.writeFileSync(config,content);const run=spawnSync(process.execPath,[script,'--config',config],{encoding:'utf8'});assert.equal(run.status,1);assert.ok(!`${run.stdout}${run.stderr}`.includes('PRIVATE_SENTINEL'));}});
} finally {fs.rmSync(sandbox,{recursive:true,force:true});}
console.log(`PASS ${checks} service-readiness synthetic checks; no env, service, administrator bootstrap or database accessed.`);
