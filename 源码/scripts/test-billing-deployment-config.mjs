// All apply/check operations occur in a newly created synthetic temporary root.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {billingDeploymentVars} from './billing-deployment-config.mjs';
import {originalPriceValidator,validEd25519PublicKey,validateServiceConfig} from './service-readiness.mjs';
const validatePrice=await originalPriceValidator(undefined,{now:Date.parse('2026-11-03T02:00:00Z')});
const price=JSON.parse(fs.readFileSync(new URL('./deepseek-prices.public.example.json',import.meta.url),'utf8'))[0];
const billing={enabled:'true',prices:[price],rechargeQrUrl:'/payment-qr-a84373c7d7055e0c.jpg',rechargeInstructions:'Synthetic manual review only'};
let checks=0;const check=(name,fn)=>{fn();checks++;console.log(`PASS ${name}`);};
check('billing generation defaults disabled with no prices',()=>assert.deepEqual(billingDeploymentVars(undefined,validatePrice),{BILLING_ENABLED:'false',BILLING_PRICES_JSON:'[]'}));
check('reject unknown settings and strip unknown price properties',()=>{assert.throws(()=>billingDeploymentVars({...billing,DEEPSEEK_API_KEY:'sentinel'},validatePrice));assert.ok(!JSON.stringify(billingDeploymentVars({...billing,prices:[{...price,privateKey:'sentinel'}]},validatePrice)).includes('sentinel'));});
check('enabled billing rejects mismatch and invalid prices',()=>{for(const change of [{enabled:true},{prices:[]},{prices:[{...price,model:'other'}]},{prices:[{...price,conversionDenominator:0}]},{rechargeQrUrl:'//foreign.org/q.jpg'},{rechargeInstructions:''}])assert.throws(()=>billingDeploymentVars({...billing,...change},validatePrice));});
check('schedule metadata survives allowlist and nested unknown secrets are stripped',()=>{
 const p=structuredClone(price);p.deepseek.privateKey='PRIVATE_NESTED_SENTINEL';p.deepseek.calendar.privateKey='PRIVATE_NESTED_SENTINEL';p.deepseek.peak.privateKey='PRIVATE_NESTED_SENTINEL';
 const vars=billingDeploymentVars({...billing,prices:[p]},validatePrice);
 assert.deepEqual(JSON.parse(vars.BILLING_PRICES_JSON),[price]);assert.ok(!JSON.stringify(vars).includes('PRIVATE_NESTED_SENTINEL'));
 const legacy={...price};delete legacy.deepseek;assert.throws(()=>billingDeploymentVars({...billing,prices:[legacy]},validatePrice));
});
check('public key canonical valid point and weak key rejection',()=>{assert.equal(validEd25519PublicKey(Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a','hex').toString('base64')),true);for(const bytes of [Buffer.alloc(32),Buffer.from([1,...Array(31).fill(0)]),Buffer.alloc(32,255),Buffer.alloc(32,7)])assert.equal(validEd25519PublicKey(bytes.toString('base64')),false);});
check('manifest rejects native-incompatible URLs and placeholder secrets',()=>{for(const u of [' https://updates.transight-reader.org/m.json','https://updates.transight-reader.org/m.json?x=1','https://updates.transight-reader.org\\m.json','https://updates.transight-reader.org/m.json\n'])assert.ok(validateServiceConfig({TRANSIGHT_UPDATE_MANIFEST_URL:u},{validatePrice}).issues.some(i=>i.field==='TRANSIGHT_UPDATE_MANIFEST_URL'));assert.ok(validateServiceConfig({AUTH_SECRET:'REPLACE_WITH_REAL_SECRET_'.repeat(3)},{validatePrice}).issues.some(i=>i.field==='AUTH_SECRET'));});
const source=fileURLToPath(new URL('../',import.meta.url)),sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'transight-deployment-synthetic-'));
try{
 for(const dir of ['scripts','lib/billing','dist/server','.sites-runtime/cloudflare'])fs.mkdirSync(path.join(sandbox,dir),{recursive:true});
 for(const name of ['prepare-cloudflare.mjs','service-readiness.mjs','billing-deployment-config.mjs'])fs.copyFileSync(path.join(source,'scripts',name),path.join(sandbox,'scripts',name));
 for(const file of ['money.ts','pricing.ts'])fs.copyFileSync(path.join(source,'lib/billing',file),path.join(sandbox,'lib/billing',file));
 fs.writeFileSync(path.join(sandbox,'package.json'),'{"type":"module"}');
 fs.writeFileSync(path.join(sandbox,'dist/server/wrangler.json'),JSON.stringify({compatibility_date:'2026-01-01',compatibility_flags:[],assets:{},rules:[]}));
 const target={accountId:'11111111111111111111111111111111',databaseId:'11111111-1111-4111-8111-111111111111',databaseName:'synthetic-db',workerName:'synthetic-worker',origin:'https://synthetic.transight-reader.org',billing};
 const targetFile=path.join(sandbox,'.sites-runtime/cloudflare/target.json');
 fs.writeFileSync(targetFile,JSON.stringify(target));
 fs.writeFileSync(path.join(sandbox,'.dev.vars'),'DEEPSEEK_API_KEY="synthetic-private-provider-sentinel"\n');
 const run=args=>spawnSync(process.execPath,['--import',"data:text/javascript,Date.now%3D()%3D%3EDate.parse('2026-11-03T02:00:00Z')",path.join(sandbox,'scripts/prepare-cloudflare.mjs'),...args],{cwd:sandbox,encoding:'utf8'});
 check('original check path uses disabled synthetic vars without secrets',()=>{const r=run(['--check']);assert.equal(r.status,0,r.stderr);const vars=JSON.parse(fs.readFileSync(path.join(sandbox,'.sites-runtime/cloudflare-dry-run/wrangler.json'))).vars;assert.equal(vars.BILLING_ENABLED,'false');assert.equal(vars.BILLING_PRICES_JSON,'[]');assert.equal(fs.existsSync(path.join(sandbox,'.sites-runtime/cloudflare-dry-run/secrets.json')),false);});
 check('original apply generation carries public billing to foreground/background',()=>{const r=run([]);assert.equal(r.status,0,r.stderr);for(const file of ['wrangler.json','background-wrangler.json']){const output=fs.readFileSync(path.join(sandbox,'.sites-runtime/cloudflare',file),'utf8'),vars=JSON.parse(output).vars;assert.equal(vars.BILLING_ENABLED,'true');assert.deepEqual(JSON.parse(vars.BILLING_PRICES_JSON),[price]);assert.equal(vars.BILLING_RECHARGE_QR_URL,billing.rechargeQrUrl);assert.ok(!output.includes('synthetic-private-provider-sentinel'));}assert.ok(!r.stdout.includes('synthetic-private-provider-sentinel'));});
 check('invalid billing refuses generation before existing files change',()=>{const output=path.join(sandbox,'.sites-runtime/cloudflare/wrangler.json'),before=fs.readFileSync(output);fs.writeFileSync(targetFile,JSON.stringify({...target,billing:{...billing,prices:[]}}));assert.equal(run([]).status,1);assert.deepEqual(fs.readFileSync(output),before);});
}finally{fs.rmSync(sandbox,{recursive:true,force:true});}
console.log(`PASS ${checks} deployment configuration synthetic checks; no real environment or database accessed.`);
