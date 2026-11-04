import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

const output = path.resolve('.sites-runtime/account-tests'); fs.mkdirSync(output, {recursive: true});
fs.writeFileSync(path.join(output, 'fixture.mjs'), `export const env={}; export async function getChatGPTUser(){return {userId:'local_seedy'};} export class LibraryError extends Error{constructor(message,status=400){super(message);this.status=status;}}`);
for (const [name, file] of [['schema','db/schema.ts'], ...['account-config','account-username','account-email','auth','account-auth-handler','account-legacy','account-lifecycle'].map(name => [name, `lib/${name}.ts`])]) {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText
    .replace(/from 'cloudflare:workers'/g, "from './fixture.mjs'")
    .replace(/from '@\/db\/schema'/g, "from './schema.mjs'")
    .replace(/from '@\/app\/chatgpt-auth'/g, "from './fixture.mjs'")
    .replace(/from '\.\/library-store'/g, "from './fixture.mjs'")
    .replace(/from '(\.\/[^']+)'/g, (_, id) => `from '${id.endsWith('.mjs') ? id : id + '.mjs'}'`)
    .replace(/import\.meta\.env\.DEV/g, '(env.__DEV !== false)');
  fs.writeFileSync(path.join(output, `${name}.mjs`), code);
}
const load = name => import(pathToFileURL(path.join(output, `${name}.mjs`)));
const {env} = await load('fixture'), db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const file of fs.readdirSync('drizzle').filter(name => name.endsWith('.sql')).sort()) db.exec(fs.readFileSync(path.join('drizzle', file), 'utf8'));
const execute = prepared => {
  const results = prepared.statement.columns().length ? prepared.statement.all(...prepared.values) : [];
  const changes = prepared.statement.columns().length ? 0 : Number(prepared.statement.run(...prepared.values).changes);
  return {success: true, results, meta: {changes}};
};
env.DB = {
  prepare(sql) {
    const statement = db.prepare(sql); let values = [];
    return {statement, get values(){return values;}, bind(...input){values=input;return this;},
      async first(){return statement.get(...values) || null;}, async all(){return execute(this);}, async run(){return execute(this);},
      async raw(){statement.setReturnArrays(true);return statement.all(...values);}};
  },
  async batch(statements) {db.exec('BEGIN');try {const result=statements.map(execute);db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}},
};
Object.assign(env, {AUTH_MODE:'transight', AUTH_ORIGIN:'http://127.0.0.1:5173', AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID()});
const {createReaderAuth} = await load('auth'), config = await load('account-config');
const base = env.AUTH_ORIGIN, password = crypto.randomUUID(), cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
let requestId = 0;
async function call(auth, route, body, cookie='', extra={}) {
  return auth.handler(new Request(`${base}/api/auth/${route}`, {method: body === undefined ? 'GET':'POST', headers: {origin:base, 'content-type':'application/json', 'cf-connecting-ip':`192.0.2.${++requestId}`, ...(cookie ? {cookie} : {}), ...extra}, ...(body === undefined ? {} : {body:JSON.stringify(body)})}));
}
const nativeAuth=createReaderAuth(), {handleAccountRequest}=await load('account-auth-handler');
const auth={handler:handleAccountRequest,api:nativeAuth.api};
assert.equal(config.accountMode(), 'transight'); env.AUTH_MODE='other';assert.equal(config.accountMode(),'chatgpt');env.AUTH_MODE='transight';
const short = await call(auth,'sign-up/username',{username:'reader_a',password:'short'});assert.equal(short.status,400);
const a = await call(auth,'sign-up/username',{username:'Reader_A',password,email:'ignored@example.invalid',name:'ignored'});assert.equal(a.status,200);
const aData = await a.json(), aCookie = cookies(a);assert.ok(aCookie);assert.match(a.headers.get('set-cookie'),/HttpOnly/i);assert.match(a.headers.get('set-cookie'),/SameSite=Lax/i);
const stored = db.prepare('SELECT password FROM transight_auth_accounts WHERE user_id=?').get(aData.user.id).password;assert.notEqual(stored,password);assert.ok(stored.length>100);
const duplicate = await call(auth,'sign-up/username',{username:'READER_a',password});assert.equal(duplicate.status,400);
const b = await call(auth,'sign-up/username',{username:'reader_b',password});assert.equal(b.status,200);const bCookie=cookies(b), bData=await b.json();assert.notEqual(aData.user.id,bData.user.id);
assert.equal((await auth.api.getSession({headers:new Headers({cookie:aCookie})})).user.id,aData.user.id);
assert.equal((await auth.api.getSession({headers:new Headers({cookie:bCookie})})).user.id,bData.user.id);
assert.equal(await auth.api.getSession({headers:new Headers({cookie:'transight.session_token=forged'})}),null);
const badLogin = await call(auth,'sign-in/username',{username:'reader_a',password:crypto.randomUUID()});assert.equal(badLogin.status,401);
const csrf = await call(auth,'sign-out',{},aCookie,{origin:'https://malicious.example'});assert.equal(csrf.status,403);
assert.ok(await auth.api.getSession({headers:new Headers({cookie:aCookie})}));
assert.equal((await call(auth,'sign-out',{},aCookie)).status,200);assert.equal(await auth.api.getSession({headers:new Headers({cookie:aCookie})}),null);
const login = await call(auth,'sign-in/username',{username:' READER_A ',password,rememberMe:false});assert.equal(login.status,200);assert.doesNotMatch(login.headers.get('set-cookie'),/Max-Age=604800/i);
db.prepare('UPDATE transight_auth_sessions SET expires_at=? WHERE user_id=?').run(Date.now()-1000,aData.user.id);
assert.equal(await auth.api.getSession({headers:new Headers({cookie:cookies(login)})}),null);
const oldExpiry=Date.now()+5*24*60*60*1000;
db.prepare('UPDATE transight_auth_sessions SET expires_at=?,updated_at=? WHERE user_id=?').run(oldExpiry,Date.now()-2*24*60*60*1000,bData.user.id);
await auth.api.getSession({headers:new Headers({cookie:bCookie}),query:{disableRefresh:true}});
assert.equal(db.prepare('SELECT expires_at FROM transight_auth_sessions WHERE user_id=?').get(bData.user.id).expires_at,oldExpiry);
const renewed=await call(auth,'get-session',undefined,bCookie);assert.equal(renewed.status,200);assert.match(renewed.headers.get('set-cookie'),/Max-Age=604800/i);
assert.ok(db.prepare('SELECT expires_at FROM transight_auth_sessions WHERE user_id=?').get(bData.user.id).expires_at>oldExpiry);

// Concurrent requests share one atomic database counter, not isolate memory.
const limited = await Promise.all(Array.from({length:12},()=>call(auth,'sign-in/username',{username:'missing_user',password},'',{'cf-connecting-ip':'198.51.100.7'})));
assert.equal(limited.filter(response=>response.status===429).length,2);assert.ok(limited.filter(response=>response.status===429).every(response=>Number(response.headers.get('x-retry-after'))>0));

// The public wrapper never accepts new email registrations or internal-email login.
assert.equal(aData.user.username,'reader_a');assert.equal(aData.user.name,'reader_a');
assert.match(aData.user.email,/@accounts\.transight\.invalid$/);
assert.equal((await call(auth,'sign-up/email',{name:'Mail',email:'mail@example.invalid',password})).status,404);
assert.equal((await call(auth,'sign-in/email',{email:aData.user.email,password})).status,400);
for(const username of ['ab','a'.repeat(31),'reader.name','中文账号','user name'])
  assert.equal((await call(auth,'sign-up/username',{username,password})).status,400);
assert.equal((await call(auth,'update-user',{username:'new_account'})).status,401);
assert.equal((await call(auth,'update-user',{username:'new_account'},bCookie)).status,400);
const foreign=await call(auth,'sign-up/username',{username:'foreign_user',password},'',{origin:'https://malicious.example'});assert.equal(foreign.status,403);
assert.equal(db.prepare('SELECT count(*) AS n FROM transight_auth_users WHERE username=?').get('foreign_user').n,0);
const malformed=await auth.handler(new Request(base+'/api/auth/sign-up/username',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:'broken'}));assert.equal(malformed.status,400);
const oversized=await call(auth,'sign-up/username',{username:'oversized',password,extra:'x'.repeat(16000)});assert.equal(oversized.status,413);

// Old email accounts can claim a username without changing their ID or data.
const old=await call(nativeAuth,'sign-up/email',{name:'Existing Reader',email:'existing@example.invalid',password});assert.equal(old.status,200);
const oldData=await old.json(), oldCookie=cookies(old), oldOwner='transight:'+oldData.user.id;
db.prepare('INSERT INTO library_books (owner_id,id,title,author,format,chapter_count,chapter_index,page_index,progress,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(oldOwner,'old-owned-book','Book','Author','EPUB',4,1,2,40,1,2);
assert.equal((await call(auth,'sign-in/email',{email:'EXISTING@example.invalid',password})).status,200);
assert.equal((await call(auth,'update-user',{username:'reader_b'},oldCookie)).status,400);
assert.equal((await call(auth,'update-user',{username:'Existing_Reader'},oldCookie)).status,200);
const rebound=await call(auth,'sign-in/username',{username:'EXISTING_reader',password});assert.equal(rebound.status,200);assert.equal((await rebound.json()).user.id,oldData.user.id);
assert.equal(db.prepare('SELECT progress FROM library_books WHERE owner_id=?').get(oldOwner).progress,40);
assert.equal((await call(auth,'update-user',{username:'changed_name'},oldCookie)).status,400);
assert.equal((await call(auth,'sign-in/email',{email:'existing@example.invalid',password})).status,200);

// Mail settings do not enable verification or send to placeholder addresses.
Object.assign(env,{AUTH_EMAIL_ACCOUNT_ID:'a'.repeat(32),AUTH_EMAIL_TOKEN:'fixture-only',AUTH_EMAIL_FROM:'hello@example.invalid'});
const originalFetch=globalThis.fetch;let mailRequests=0;
globalThis.fetch=async()=>{mailRequests++;throw Error('Unexpected outgoing mail');};
try {
  const signup=await call(auth,'sign-up/username',{username:'no_mail_needed',password});assert.equal(signup.status,200);assert.ok((await signup.json()).token);
  for(const route of ['request-password-reset','send-verification-email','reset-password','verify-email']) assert.equal((await call(auth,route,{})).status,404);
  assert.equal(mailRequests,0);
} finally {globalThis.fetch=originalFetch;delete env.AUTH_EMAIL_ACCOUNT_ID;delete env.AUTH_EMAIL_TOKEN;delete env.AUTH_EMAIL_FROM;}

// Legacy import is one atomic claim. Duplicate sample IDs preserve newer progress.
const legacy=await load('account-legacy'), target=`transight:${aData.user.id}`;
const insert=db.prepare('INSERT INTO library_books (owner_id,id,title,author,format,chapter_count,chapter_index,page_index,progress,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
insert.run('local_seedy','leafread-original','Sample','Transight','TXT',1,0,2,30,1,20);
insert.run(target,'leafread-original','Sample','Transight','TXT',1,0,0,10,1,10);
insert.run('local_seedy','legacy-book','Legacy','QA','TXT',1,0,1,50,1,15);
env.READER_STORAGE='d1';
db.prepare('UPDATE library_books SET object_key=? WHERE owner_id=? AND id=?').run('original-key','local_seedy','legacy-book');
db.prepare('INSERT INTO reading_text_objects VALUES (?,?,?,?,?,?)').run('local_seedy','original-key','v1',2,1,1);
db.prepare('INSERT INTO reading_text_parts VALUES (?,?,?,?,?)').run('local_seedy','original-key','v1',0,'{}');
db.prepare('INSERT INTO reading_favorites (owner_id,id,book_id,kind,book_title,chapter_title,text,meaning,context,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run('local_seedy','favorite','legacy-book','word','Legacy','One','word','词语','A word.',1);
db.prepare('INSERT INTO reading_favorites (owner_id,id,book_id,kind,book_title,chapter_title,text,meaning,context,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(target,'favorite','legacy-book','word','Legacy','One','word','','A word.',1);
const realBatch=env.DB.batch;
env.DB.batch=async statements=>realBatch([...statements.slice(0,2),env.DB.prepare('INSERT INTO transight_auth_users (id,name,email,created_at,updated_at) VALUES (?,?,?,?,?)').bind(aData.user.id,'Duplicate','duplicate@example.invalid',1,1),...statements.slice(2)]);
await assert.rejects(()=>legacy.importLegacyLibrary('local_seedy',target),/UNIQUE/);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transight_legacy_claims').get().n,0);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM library_books WHERE owner_id=?').get('local_seedy').n,2);
assert.equal(db.prepare('SELECT content FROM reading_text_parts WHERE owner_id=?').get('local_seedy').content,'{}');
env.DB.batch=realBatch;
assert.deepEqual(await legacy.importLegacyLibrary('local_seedy',target),{books:2,favorites:1});
assert.equal(db.prepare('SELECT page_index FROM library_books WHERE owner_id=? AND id=?').get(target,'leafread-original').page_index,2);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM library_books WHERE owner_id=?').get('local_seedy').n,0);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reading_favorites WHERE owner_id=?').get(target).n,1);
assert.equal(db.prepare('SELECT meaning FROM reading_favorites WHERE owner_id=?').get(target).meaning,'词语');
assert.equal(db.prepare('SELECT content FROM reading_text_parts WHERE owner_id=?').get(target).content,'{}');
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reading_text_objects WHERE owner_id=?').get('local_seedy').n,0);
await assert.rejects(()=>legacy.importLegacyLibrary('local_seedy',`transight:${bData.user.id}`),/已导入/);
await assert.rejects(()=>legacy.importLegacyLibrary('forged',target),/无法导入/);
env.__DEV=false;env.AUTH_ORIGIN='https://reader.example.invalid';assert.equal(await legacy.trustedLegacyOwner(),null);assert.deepEqual(config.accountTrustedOrigins(),[env.AUTH_ORIGIN]);
assert.equal(config.accountOrigin(),env.AUTH_ORIGIN);env.AUTH_ORIGIN='http://reader.example.invalid';assert.throws(()=>config.accountOrigin(),/Invalid/);
env.AUTH_ORIGIN='https://reader.example.invalid';
const productionAuth=createReaderAuth();
const secureLogin=await productionAuth.handler(new Request(env.AUTH_ORIGIN+'/api/auth/sign-in/username',{method:'POST',headers:{origin:env.AUTH_ORIGIN,'content-type':'application/json','cf-connecting-ip':'203.0.113.9'},body:JSON.stringify({username:'reader_b',password})}));
assert.equal(secureLogin.status,200);assert.match(secureLogin.headers.get('set-cookie'),/Secure/);assert.match(secureLogin.headers.get('set-cookie'),/__Secure-transight/);
env.AUTH_PROXY_ORIGIN='https://transight-gateway-test.netlify.app';
assert.deepEqual(config.accountTrustedOrigins(),[env.AUTH_ORIGIN,env.AUTH_PROXY_ORIGIN]);
const proxyLogin=await auth.handler(new Request(env.AUTH_ORIGIN+'/api/auth/sign-in/username',{method:'POST',headers:{origin:env.AUTH_PROXY_ORIGIN,'content-type':'application/json','cf-connecting-ip':'203.0.113.11'},body:JSON.stringify({username:'reader_b',password})}));
assert.equal(proxyLogin.status,200);assert.match(proxyLogin.headers.get('set-cookie'),/__Secure-transight/);
const foreignProxy=await auth.handler(new Request(env.AUTH_ORIGIN+'/api/auth/sign-in/username',{method:'POST',headers:{origin:'https://other-reader.netlify.app','content-type':'application/json','cf-connecting-ip':'203.0.113.12'},body:JSON.stringify({username:'reader_b',password})}));
assert.equal(foreignProxy.status,403);
env.AUTH_PROXY_ORIGIN='https://transight-gateway-test.netlify.app/not-an-origin';assert.throws(()=>config.accountTrustedOrigins(),/Invalid/);
delete env.AUTH_PROXY_ORIGIN;
db.close();
console.log('PASS: real auth password hashing, signup/login/logout, cookie/session validation and expiry, CSRF, concurrent rate limiting, username normalization/uniqueness, email-less signup, legacy email-to-username binding with stable ownership, disabled mail, atomic legacy migration, production origin isolation.');
