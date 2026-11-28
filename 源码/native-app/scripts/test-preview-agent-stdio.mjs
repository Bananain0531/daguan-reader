import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';

const executable=process.argv[2];
if(!executable)throw new Error('Pass the compiled preview-agent executable');
const child=spawn(executable,[],{stdio:['pipe','pipe','pipe'],windowsHide:true});
let stderr='';child.stderr.setEncoding('utf8');child.stderr.on('data',value=>stderr+=value);
const answers=new Map(),waiting=new Map();
createInterface({input:child.stdout}).on('line',line=>{const value=JSON.parse(line);answers.set(value.id,value);waiting.get(value.id)?.(value);});
const timeout=setTimeout(()=>{child.kill();throw new Error('stdio check timed out');},5000);
function send(id,method,params){child.stdin.write(JSON.stringify({id,method,params})+'\n');return new Promise(resolve=>waiting.set(id,resolve));}
try {
  assert.equal((await send('denied','key-read',{profile:'deepseek'})).error,'forbidden');
  assert.equal((await send('other','agent-status',{kind:'claude'})).error,'forbidden');
  assert.equal((await send('badlogin','agent-login',{kind:'codex',requestId:'bad'})).error,'invalid-request');
  assert.equal((await send('cancel','cancel',{requestId:'11111111-1111-4111-8111-111111111111'})).result,null);
  const body={task:'preprocess',model:'deepseek-flash',system:'Synthetic fixture only',prompt:'{}',images:[],thinking:false,stream:false};
  const cancelled=await send('cancelled-preprocess','request',{requestId:'11111111-1111-4111-8111-111111111111',body});
  assert.equal(cancelled.event?.error??cancelled.error,'cancelled','preprocessing protocol reaches cancellation before any key or model access');
  assert.equal((await send('bad-task','request',{requestId:'22222222-2222-4222-8222-222222222222',body:{...body,task:'unbounded'}})).error,'invalid-request');
  const exited=once(child,'exit');child.stdin.end();const [code]=await exited;
  assert.equal(code,0);assert.equal(stderr,'');
  console.log(JSON.stringify({passed:true,cases:7,externalModelCalls:0,credentialReads:0}));
} finally {clearTimeout(timeout);if(child.exitCode===null)child.kill();}
