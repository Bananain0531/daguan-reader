// Local operator tool only. No public or remote administrator bootstrap.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {hashPassword} from 'better-auth/crypto';
export const ADMIN_USERNAME='3116776691';
const root=fileURLToPath(new URL('../',import.meta.url));
const referenceFiles=['0006_transight_accounts.sql','0007_transight_usernames.sql','0023_billing.sql','0024_billing_admin.sql','0025_billing_reconciliation.sql','0026_billing_recharge_fee.sql'];
let reference;
export class AdminBootstrapError extends Error{constructor(code,message){super(message);this.name='AdminBootstrapError';this.code=code;}}
const fail=(code,message)=>{throw new AdminBootstrapError(code,message);};
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function normalizeSql(sql){
 const raw=String(sql||'').match(/'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|[A-Za-z_][A-Za-z_0-9]*|\S/g)||[];
 // Never normalize bytes inside SQL strings or quoted identifiers. In
 // particular, spaces/IF NOT EXISTS inside a literal are actual data.
 const tokens=raw.map(token=>/^[A-Za-z_][A-Za-z_0-9]*$/.test(token)?token.toLowerCase():token);
 const normalized=[];
 for(let index=0;index<tokens.length;index++){
  // Exact unquoted keyword tokens only; quoted tokens include delimiters and
  // therefore cannot match this optional SQL clause.
  if(tokens[index]==='if'&&tokens[index+1]==='not'&&tokens[index+2]==='exists'){index+=2;continue;}
  normalized.push(tokens[index]);
 }
 if(normalized.at(-1)===';')normalized.pop();
 // Serializing tokens normalizes only spacing BETWEEN them, without a global
 // replacement that could erase semantically meaningful literal whitespace.
 return JSON.stringify(normalized);
}
function objects(db){return db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND (tbl_name LIKE 'transight_auth_%' OR tbl_name LIKE 'billing_%') ORDER BY type,name").all().map(r=>({type:r.type,name:r.name,table:r.tbl_name,sql:normalizeSql(r.sql)}));}
function expectedSchema(){
 if(reference)return reference;
 const db=new DatabaseSync(':memory:');try{db.exec('PRAGMA foreign_keys=ON');for(const name of referenceFiles)db.exec(fs.readFileSync(path.join(root,'drizzle',name),'utf8').replace(/^\uFEFF/,''));reference=digest(objects(db));return reference;}finally{db.close();}
}
function checkSchema(db){
 const expected=expectedSchema();if(digest(objects(db))!==expected)fail('schema_mismatch','此文件与当前原账号/计费结构不匹配。未迁移或写入，请核对正确数据库及 0006/0007、0023–0026 迁移。');
 const health=db.prepare('PRAGMA quick_check').all();if(health.length!==1||health[0].quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)fail('database_unhealthy','完整性或外键检查未通过，已停止初始化。');
 return expected;
}
function checkEligible(db){
 if(db.prepare('SELECT id FROM transight_auth_users WHERE lower(username)=? OR name=? LIMIT 1').get(ADMIN_USERNAME,ADMIN_USERNAME))fail('reserved_account_exists','账号 3116776691 已存在（already exists）；不会提权、覆盖或重置密码。');
 if(db.prepare('SELECT user_id FROM billing_admin_roles LIMIT 1').get())fail('administrator_exists','此数据库已有管理员角色，已停止重复初始化；不会新增权限。');
}
function localFile(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||file.startsWith('\\\\')||file.startsWith('//')||file.includes('://')||file.includes('\0'))fail('invalid_target','必须显式选择已存在的本机 SQLite 绝对路径，不接受网络位置、URI 或自动选库。');
 const resolved=path.resolve(file);
 if(process.platform==='win32'&&resolved.slice(path.parse(resolved).root.length).includes(':'))fail('invalid_target','不接受 Windows 备用数据流，请选择普通 SQLite 文件。');
 if(/(?:^|[\\/])(?:test-results|\.sites-runtime)(?:[\\/]|$)|[\\/]billing-migration-recovery-[^\\/]+(?:[\\/]|$)/i.test(resolved)||/^(?:baseline|migrated|restored-baseline|pre-billing-backup)\.sqlite$/i.test(path.basename(resolved)))fail('test_database','选择的是已知隔离验证/迁移演练路径，不能作为实际管理员初始化目标。');
 for(let current=resolved;;){let info;try{info=fs.lstatSync(current);}catch{fail('target_missing','目标文件或目录不存在/不可读取；不会创建新数据库。');}if(info.isSymbolicLink())fail('redirected_target','文件或目录存在链接/重定向，已停止。请直接选择实际本机路径。');if(current===resolved&&!info.isFile())fail('invalid_target','目标不是已有普通文件。');const parent=path.dirname(current);if(parent===current)break;current=parent;}
 const canonicalPath=fs.realpathSync.native(resolved);if(canonicalPath.toLowerCase()!==resolved.toLowerCase())fail('redirected_target','目标路径被重定向，已停止初始化。');const stat=fs.statSync(canonicalPath,{bigint:true});if(stat.nlink>1n)fail('redirected_target','所选文件有多个硬链接，可能同时影响其他路径，已停止初始化。');return{canonicalPath,fileIdentity:`${stat.dev}:${stat.ino}`};
}
/** Read-only: no backup, reset, migration, or write-capable database connection. */
export function inspectLocalAdminTarget(file){
 const target=localFile(file);let db;
 try{db=new DatabaseSync(target.canonicalPath,{readOnly:true});db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN');const schemaFingerprint=checkSchema(db);checkEligible(db);const userCount=Number(db.prepare('SELECT count(*) n FROM transight_auth_users').get().n);return{...target,schemaFingerprint,userCount,administratorCount:0,reservedAccountExists:false,confirmationCode:digest({...target,schemaFingerprint}).slice(0,12).toUpperCase()};}
 catch(error){if(error instanceof AdminBootstrapError)throw error;fail('inspection_failed','无法只读核实此 SQLite 文件；未创建或修改管理员。请核对路径、权限及数据库状态。');}
 finally{if(db){try{db.exec('ROLLBACK');}catch{}db.close();}}
}
export const targetConfirmation=report=>`CREATE ${ADMIN_USERNAME} ${report.confirmationCode}`;
export function validateInitialPasswords(password,confirmation){
 if(typeof password!=='string'||password.length<10||password.length>128||password.includes('\0')||Buffer.byteLength(password,'utf8')>512)fail('invalid_password','初始密码需要 10–128 个 UTF-16 代码单元，不能包含空字符。密码不会保存为明文。');
 if(password!==confirmation)fail('passwords_differ','两次密码不一致；未创建或修改管理员。');
}
// Existing synchronous contract retained for original isolated tests.
export function createAdmin(db,passwordHash,options={}){
 if(typeof passwordHash!=='string'||passwordHash.length<50)fail('invalid_hash','A Better Auth password hash is required');
 const id=randomUUID(),now=Date.now();db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
 try{
  if(options.schemaFingerprint&&checkSchema(db)!==options.schemaFingerprint)fail('target_changed','数据库结构已改变，请重新检查并确认。');checkEligible(db);
  db.prepare('INSERT INTO transight_auth_users(id,name,email,username,email_verified,created_at,updated_at) VALUES (?,?,?,?,0,?,?)').run(id,ADMIN_USERNAME,`${randomUUID()}@accounts.transight.invalid`,ADMIN_USERNAME,now,now);
  db.prepare('INSERT INTO transight_auth_accounts(id,account_id,provider_id,user_id,password,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(randomUUID(),id,'credential',id,passwordHash,now,now);
  db.prepare('INSERT INTO billing_admin_roles(user_id,granted_at,granted_by) VALUES (?,?,?)').run(id,now,'offline-bootstrap');
  db.prepare('INSERT INTO billing_audit(id,actor_id,target_id,action,reason,details_json,created_at) VALUES (?,?,?,?,?,?,?)').run(randomUUID(),id,id,'bootstrap','Explicit offline administrator creation','{}',now);
  db.exec('COMMIT');return id;
 }catch(error){db.exec('ROLLBACK');throw error;}
}
/** First write-capable connection is only reached after exact target confirmation. */
export function initializeAdminAtTarget(report,passwordHash,confirmation){
 if(!report||typeof report.canonicalPath!=='string'||confirmation!==targetConfirmation(report))fail('target_not_confirmed','目标确认不匹配；未打开数据库进行写入。');
 const current=inspectLocalAdminTarget(report.canonicalPath);if(current.fileIdentity!==report.fileIdentity||current.schemaFingerprint!==report.schemaFingerprint||current.confirmationCode!==report.confirmationCode)fail('target_changed','文件或结构已改变，请重新预检查并确认。');let db;
 try{db=new DatabaseSync(current.canonicalPath);if(localFile(current.canonicalPath).fileIdentity!==current.fileIdentity)fail('target_changed','目标文件已替换，已停止。');return createAdmin(db,passwordHash,{schemaFingerprint:report.schemaFingerprint});}finally{db?.close();}
}
function requireTerminal(){if(!process.stdin.isTTY||!process.stdout.isTTY||typeof process.stdin.setRawMode!=='function')fail('interactive_terminal_required','请由用户在本机交互终端运行。密码不能通过参数、环境变量、重定向输入或网页传入。');}
async function confirmTarget(report){requireTerminal();const rl=createInterface({input:process.stdin,output:process.stdout,terminal:true});try{return await rl.question(`\n确认这是实际本机账号服务数据库后，请输入：${targetConfirmation(report)}\n确认：`);}finally{rl.close();}}
function secret(prompt){
 requireTerminal();process.stdout.write(prompt);process.stdin.setRawMode(true);process.stdin.resume();process.stdin.setEncoding('utf8');
 return new Promise((resolve,reject)=>{const characters=[];let overflow=0,finished=false;
  const finish=error=>{if(finished)return;finished=true;process.stdin.off('data',onData);process.stdin.off('end',ended);process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');const value=characters.join('');characters.fill('');error?reject(error):resolve(value);};
  const ended=()=>finish(new AdminBootstrapError('cancelled','输入已关闭；未创建管理员。'));
  const onData=chunk=>{for(const ch of chunk){if(ch==='\u0003')return finish(new AdminBootstrapError('cancelled','已取消；未创建管理员。'));if(ch==='\r'||ch==='\n')return finish();if(ch==='\u007f'||ch==='\b'){if(overflow)overflow--;else characters.pop();continue;}if(ch>=' '){if(characters.length<129)characters.push(ch);else overflow++;}}};process.stdin.on('data',onData);process.stdin.once('end',ended);
 });
}
async function main(){
 const args=process.argv.slice(2),checkOnly=args[0]==='--check',targetArgs=checkOnly?args.slice(1):args;
 if(targetArgs.length!==2||targetArgs[0]!=='--local-db')fail('usage','用法：node scripts/bootstrap-billing-admin.mjs [--check] --local-db <已存在的本机 SQLite 绝对路径>');if(!checkOnly)requireTerminal();const report=inspectLocalAdminTarget(targetArgs[1]);
 console.log(`只读预检查通过。\n目标：${report.canonicalPath}\n现有账号数：${report.userCount}\n管理员角色：0；保留账号：不存在\n结构：原账号与计费 0006/0007、0023–0026 匹配。\n目标确认码：${report.confirmationCode}`);
 console.log('结构匹配不证明它就是 App 实际连接的数据库。请核实服务配置；本工具不会选库、迁移、备份或配置收费。');if(checkOnly){console.log('仅完成只读检查；真实管理员未创建。');return;}
 const confirmation=await confirmTarget(report);if(confirmation!==targetConfirmation(report))fail('target_not_confirmed','未确认目标，已取消；没有输入密码或写入管理员。');let password='',repeated='',hash='';
 try{password=await secret('设置新密码（隐藏输入，10–128 个 UTF-16 代码单元）：');repeated=await secret('再次输入新密码（隐藏输入）：');validateInitialPasswords(password,repeated);hash=await hashPassword(password);password='';repeated='';const id=initializeAdminAtTarget(report,hash,confirmation);console.log(`已在上方明确选择的本机数据库创建新账号 ${ADMIN_USERNAME}，管理员角色绑定 userId ${id}。\n原账号、角色与密码没有被覆盖；未启用收费，没有部署或迁移。`);}finally{password='';repeated='';hash='';}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(error=>{console.error(error instanceof AdminBootstrapError?error.message:'管理员初始化未完成确认。请先只读核实账号是否已创建，再检查权限、结构及并发操作；工具不会自动重试。');process.exitCode=1;});
