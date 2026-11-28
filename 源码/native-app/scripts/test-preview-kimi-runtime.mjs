// Launch only official Kimi initialize + signed-out status in a new empty home.
// No login, token import, completion, system user credential read or network test.
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {spawn} from 'node:child_process';import {createInterface} from 'node:readline';import {once} from 'node:events';
const executable=process.argv[2];if(!executable)throw new Error('Pass the built helper beside its bundled Kimi runtime');
const isolated=fs.mkdtempSync(path.join(os.tmpdir(),'reader-kimi-empty-'));
const env={...process.env,LOCALAPPDATA:path.join(isolated,'local'),APPDATA:path.join(isolated,'roaming'),USERPROFILE:path.join(isolated,'user')};
for(const name of ['LOCALAPPDATA','APPDATA','USERPROFILE'])fs.mkdirSync(env[name],{recursive:true});
const child=spawn(executable,[],{env,stdio:['pipe','pipe','pipe'],windowsHide:true});let stderr='';child.stderr.on('data',data=>stderr+=data.toString());
const timer=setTimeout(()=>{child.kill();throw new Error('official empty-home status timed out');},28000);
try{const response=new Promise((resolve,reject)=>{child.on('error',reject);createInterface({input:child.stdout}).on('line',line=>resolve(JSON.parse(line)));});child.stdin.write(JSON.stringify({id:'empty-kimi',method:'agent-status',params:{kind:'kimi'}})+'\n');const result=await response;assert.deepEqual(result,{id:'empty-kimi',result:{installed:true,authenticated:false,models:[]}});const exited=once(child,'exit');child.stdin.end();assert.equal((await exited)[0],0);assert.equal(stderr,'');const report={passed:true,officialRuntime:'Kimi Code 2.8.1',installed:true,authenticated:false,emptyIdentity:isolated,realLogin:false,modelCalls:0};fs.writeFileSync(path.join(path.dirname(executable),'kimi-runtime-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}finally{clearTimeout(timer);if(child.exitCode===null)child.kill();}
