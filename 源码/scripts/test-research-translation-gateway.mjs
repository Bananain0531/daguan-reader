import assert from 'node:assert/strict';
import {createReaderGateway} from '../netlify/reader-gateway.mjs';
const origin='https://reader.example.test';
const settings={frontendOrigin:origin,backendOrigin:'https://backend.example.test',proxySecret:'test-only-proxy-secret-01234567890123456789'};
let release,forwarded;
const gateway=createReaderGateway(settings,async request=>{forwarded=request;return new Promise(resolve=>{release=resolve;});},10);
const request=new Request(origin+'/api/research/translation',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Reading-Owner':'test-owner'},body:JSON.stringify({documentId:'pdf-test',blocks:[]})});
const response=await gateway(request,{});
assert.match(response.headers.get('content-type'),/application\/vnd\.transight\.stream\+json/);
assert.equal(response.headers.get('cache-control'),'private, no-store');
const reader=response.body.getReader();assert.equal(new TextDecoder().decode((await reader.read()).value).trim(),'');
assert.equal(new URL(forwarded.url).pathname,'/api/research/translation');assert.equal(forwarded.headers.get('X-Reading-Owner'),'test-owner');
release(Response.json({error:'本批需要稍后重试'},{status:429}));let wire='';while(true){const part=await reader.read();if(part.done)break;wire+=new TextDecoder().decode(part.value);}
assert.deepEqual(JSON.parse(wire),{status:429,data:{error:'本批需要稍后重试'}});
console.log('PASS research translation gateway: immediate heartbeat, private forwarding, account scope and preserved logical quota status.');
