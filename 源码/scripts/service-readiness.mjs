// Offline configuration review only. Never loads .env/.dev.vars, contacts a
// service, opens a database, initializes an administrator or enables billing.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {stripTypeScriptTypes} from 'node:module';

export function validServiceOrigin(value, development = false) {
  if (typeof value !== 'string' || value !== value.trim() || /[\\\r\n]/.test(value)) return false;
  try {
    const u = new URL(value);
    const loopback = development && u.protocol === 'http:' && u.hostname === '127.0.0.1';
    const placeholder = /(?:^|\.)(?:localhost|invalid|test|example|example\.com|example\.org|example\.net)$/.test(u.hostname) || /^(?:127\.|0\.|\[::1\]$)/.test(u.hostname);
    return (u.protocol === 'https:' || loopback) && (loopback || !placeholder) && u.origin === value && !u.username && !u.password;
  } catch { return false; }
}

const placeholderSecret = value => /(?:replace|change.?me|placeholder|your[_ -]?(?:secret|key)|example)/i.test(value);
export function validEd25519PublicKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return false;
  const bytes=Buffer.from(value,'base64');
  if(bytes.length!==32||bytes.toString('base64')!==value)return false;
  // Canonical Edwards25519 compressed point, on-curve, and not small order.
  // Match the native VerifyingKey::from_bytes + is_weak gate without an SDK.
  const p=(1n<<255n)-19n,mod=x=>((x%p)+p)%p;
  const pow=(a,n)=>{let r=1n;for(a=mod(a);n;n>>=1n,a=mod(a*a))if(n&1n)r=mod(r*a);return r;};
  const inverse=x=>pow(x,p-2n),d=mod(-121665n*inverse(121666n));
  const sign=bytes[31]>>7;bytes[31]&=127;
  let y=0n;for(let i=31;i>=0;i--)y=(y<<8n)+BigInt(bytes[i]);
  if(y>=p)return false;
  const y2=mod(y*y),denominator=mod(d*y2+1n);if(!denominator)return false;
  const x2=mod((y2-1n)*inverse(denominator));let x=pow(x2,(p+3n)/8n);
  if(mod(x*x)!==x2)x=mod(x*pow(2n,(p-1n)/4n));
  if(mod(x*x)!==x2||(x===0n&&sign))return false;
  if(Number(x&1n)!==sign)x=p-x;
  for(let i=0;i<3;i++){
    const xx=mod(x*x),yy=mod(y*y),product=mod(d*xx*yy),a=mod(1n+product),b=mod(1n-product);
    if(!a||!b)return false;
    [x,y]=[mod(2n*x*y*inverse(a)),mod((yy+xx)*inverse(b))];
  }
  return !(x===0n&&y===1n);
}

export function validateServiceConfig(config, {development = false, validatePrice} = {}) {
  const issues = [];
  const add = (field, code) => issues.push({field, code});
  if (!config || typeof config !== 'object' || Array.isArray(config) || ![Object.prototype,null].includes(Object.getPrototypeOf(config)) || Object.keys(config).some(key=>['__proto__','prototype','constructor'].includes(key))) return {configurationValid:false, issues:[{field:'config',code:'plain_object_required'}], operationallyVerified:false};
  if (config.AUTH_MODE !== 'transight') add('AUTH_MODE','original_account_mode_required');
  for (const field of ['AUTH_ORIGIN','TRANSIGHT_ACCOUNT_ORIGIN']) if (!validServiceOrigin(config[field],development)) add(field,'exact_https_origin_required');
  if (config.AUTH_ORIGIN !== config.TRANSIGHT_ACCOUNT_ORIGIN) add('TRANSIGHT_ACCOUNT_ORIGIN','account_origin_mismatch');
  for (const field of ['AUTH_SECRET','AI_CONFIG_SECRET']) if (typeof config[field] !== 'string' || config[field].trim().length < 32 || /[\r\n\0]/.test(config[field]) || placeholderSecret(config[field])) add(field,'secret_minimum_32_required');
  // A declarative binding name is not proof of a real database or its schema.
  if (config.databaseBinding !== 'DB') add('databaseBinding','original_DB_binding_required');
  if (!['true','false'].includes(config.BILLING_ENABLED)) add('BILLING_ENABLED','explicit_boolean_string_required');
  if (typeof config.DEEPSEEK_API_KEY !== 'string' || !config.DEEPSEEK_API_KEY.trim() || /[\r\n\0]/.test(config.DEEPSEEK_API_KEY) || placeholderSecret(config.DEEPSEEK_API_KEY)) add('DEEPSEEK_API_KEY','server_key_required');
  if (!['deepseek-flash','deepseek-v4-pro'].includes(config.DEEPSEEK_MODEL)) add('DEEPSEEK_MODEL','supported_model_required');
  let prices;
  try {
    prices = JSON.parse(config.BILLING_PRICES_JSON);
    if (!Array.isArray(prices)) throw new Error();
    const seen = new Set();
    for (const price of prices) {
      if (!validatePrice) throw new Error();
      validatePrice(price); // Reuse the original ledger's price validation.
      if (seen.has(price.model)) throw new Error();
      seen.add(price.model);
    }
    if (config.BILLING_ENABLED === 'true' && prices.some(p => !p.deepseek)) throw new Error();
    if (config.BILLING_ENABLED === 'true' && !prices.some(p => p.model === config.DEEPSEEK_MODEL)) throw new Error();
  } catch { add('BILLING_PRICES_JSON','original_ledger_price_validation_failed'); }
  if (config.AUTH_PROXY_ORIGIN) {
    if (!validServiceOrigin(config.AUTH_PROXY_ORIGIN,development)) add('AUTH_PROXY_ORIGIN','exact_https_origin_required');
    if (typeof config.AUTH_PROXY_SECRET !== 'string' || config.AUTH_PROXY_SECRET.trim().length < 32 || /[\r\n\0]/.test(config.AUTH_PROXY_SECRET) || placeholderSecret(config.AUTH_PROXY_SECRET)) add('AUTH_PROXY_SECRET','secret_minimum_32_required');
  }
  if (config.BILLING_ENABLED === 'true') {
    if (typeof config.BILLING_RECHARGE_QR_URL !== 'string' || !/^\/(?!\/)[a-zA-Z0-9/_\-.]+\.(?:png|jpe?g|webp)$/i.test(config.BILLING_RECHARGE_QR_URL) || config.BILLING_RECHARGE_QR_URL.split('/').includes('..')) add('BILLING_RECHARGE_QR_URL','public_image_path_required');
    if (typeof config.BILLING_RECHARGE_INSTRUCTIONS !== 'string' || !config.BILLING_RECHARGE_INSTRUCTIONS.trim()) add('BILLING_RECHARGE_INSTRUCTIONS','manual_review_instructions_required');
  }
  const updateFields = ['TRANSIGHT_UPDATE_MANIFEST_URL','TRANSIGHT_UPDATE_PUBLIC_KEY','TRANSIGHT_UPDATE_RELEASE_ORIGIN'];
  if (updateFields.some(field=>Boolean(config[field]))) {
    if (!validServiceOrigin(config.TRANSIGHT_UPDATE_RELEASE_ORIGIN,development)) add('TRANSIGHT_UPDATE_RELEASE_ORIGIN','exact_https_origin_required');
    try {
      if (typeof config.TRANSIGHT_UPDATE_MANIFEST_URL !== 'string' || config.TRANSIGHT_UPDATE_MANIFEST_URL !== config.TRANSIGHT_UPDATE_MANIFEST_URL.trim() || /[\\\r\n]/.test(config.TRANSIGHT_UPDATE_MANIFEST_URL)) throw new Error();
      const u = new URL(config.TRANSIGHT_UPDATE_MANIFEST_URL);
      if (!validServiceOrigin(u.origin,development) || u.username || u.password || u.search || u.hash) throw new Error();
    } catch { add('TRANSIGHT_UPDATE_MANIFEST_URL','trusted_https_manifest_required'); }
    const key = config.TRANSIGHT_UPDATE_PUBLIC_KEY;
    if (!validEd25519PublicKey(key)) add('TRANSIGHT_UPDATE_PUBLIC_KEY','ed25519_valid_nonweak_point_required');
  }
  return {configurationValid:issues.length === 0, issues, billingEnabled:config.BILLING_ENABLED === 'true', operationallyVerified:false,
    unverified:['database_identity_and_migrations','original_administrator_role','provider_connectivity_and_usage','native_compiled_origin','deployment_and_real_device']};
}

export async function originalPriceValidator(root = fileURLToPath(new URL('../',import.meta.url)), {now} = {}) {
  // Load only pure billing math/selector; no service, environment or database imports.
  const money = fs.readFileSync(path.join(root,'lib/billing/money.ts'),'utf8');
  const pricing = fs.readFileSync(path.join(root,'lib/billing/pricing.ts'),'utf8').replace(/^import .*?from ['"]\.\/money['"];?\r?\n/m,'');
  const code = stripTypeScriptTypes(money+'\n'+pricing,{mode:'strip'});
  const module = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  return value => {module.validatePrice(value); if(value.deepseek) module.selectNewPrice(value,now ?? Date.now()); return value;};
}

export async function main(args = process.argv.slice(2)) {
  if (!args.length) {
    console.log(JSON.stringify({mode:'read-only',configurationValid:false,operationallyVerified:false,
      next:'Provide an explicitly selected JSON with --config <absolute-path>; no environment files are automatically read.',
      template:'scripts/service-config.example.json'},null,2));
    return 2;
  }
  if (![2,3].includes(args.length) || args[0] !== '--config' || !path.isAbsolute(args[1]) || (args.length === 3 && args[2] !== '--development')) throw new Error('Usage: node scripts/service-readiness.mjs --config <absolute JSON path> [--development]');
  let config;
  try {
    const descriptor = fs.openSync(args[1],'r');
    try {
      const stat = fs.fstatSync(descriptor);
      if (!stat.isFile() || stat.size > 65536) throw new Error();
      const bytes = Buffer.alloc(65537);
      const size = fs.readSync(descriptor,bytes,0,bytes.length,0);
      if (size > 65536) throw new Error();
      config = JSON.parse(bytes.subarray(0,size).toString('utf8').replace(/^\uFEFF/,''),(key,value)=>{
        if (['__proto__','prototype','constructor'].includes(key)) throw new Error();
        return value;
      });
    } finally { fs.closeSync(descriptor); }
  }
  catch { throw new Error('Cannot read selected JSON configuration. Values were not displayed.'); }
  const report = validateServiceConfig(config,{development:args[2] === '--development',validatePrice:await originalPriceValidator()});
  console.log(JSON.stringify(report,null,2));
  return report.configurationValid ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then(code=>{process.exitCode=code;}).catch(()=>{console.error('Read-only configuration review failed. Use --config <absolute JSON path> [--development]. No values were displayed.');process.exitCode=1;});
}
