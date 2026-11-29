'use client';
import FileHashWorker from '../../workers/file-hash-worker?worker';
import {hashBlobStream} from './file-hash-core';
const cached=new WeakMap<Blob,Promise<string>>();
export function streamingFileHash(blob:Blob){
  const existing=cached.get(blob);if(existing)return existing;
  const pending=(async()=>{
    if(typeof Worker==='undefined'||blob.size<1048576)return hashBlobStream(blob,true);
    try{return await new Promise<string>((resolve,reject)=>{const worker=new FileHashWorker({type:'module'});worker.onmessage=event=>{worker.terminate();if(event.data.digest)resolve(event.data.digest);else reject(new Error('文件校验未完成。'));};worker.onerror=()=>{worker.terminate();reject(new Error('后台文件校验未完成。'));};worker.postMessage({blob});});}
    catch{return hashBlobStream(blob,true);}
  })();cached.set(blob,pending);void pending.catch(()=>cached.delete(blob));return pending;
}
