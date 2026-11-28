import {hashBlobStream} from '../lib/local-data/file-hash-core';
self.onmessage=async(event:MessageEvent<{blob:Blob}>)=>{try{self.postMessage({digest:await hashBlobStream(event.data.blob)});}catch{self.postMessage({error:'原文件校验未完成。'});}};
