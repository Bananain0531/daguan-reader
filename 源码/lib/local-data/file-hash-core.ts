import {sha256} from '@noble/hashes/sha2.js';
export async function hashBlobStream(blob:Blob,yieldToMain=false):Promise<string>{
  const hash=sha256.create(),reader=blob.stream().getReader();let sinceYield=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;hash.update(value);sinceYield+=value.byteLength;if(yieldToMain&&sinceYield>=262144){sinceYield=0;await new Promise(resolve=>setTimeout(resolve,0));}}return Array.from(hash.digest(),b=>b.toString(16).padStart(2,'0')).join('');}
  finally{reader.releaseLock();hash.destroy();}
}
