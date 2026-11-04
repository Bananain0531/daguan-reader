/// <reference lib="webworker" />
import {createLocalIndex,retrieveEvidence,type Boundary,type LocalRetrievalIndex} from './retrieval-core';
import type {SourceParagraph} from '../content-index';
const indexes=new Map<string,LocalRetrievalIndex>();
self.onmessage=(event:MessageEvent<{id:number;key:string;paragraphs?:SourceParagraph[];question:string;selected:string;anchor:Boundary;boundary?:Boundary}>)=>{
 const input=event.data;try{if(input.paragraphs){if(indexes.size>=2)indexes.delete(indexes.keys().next().value!);indexes.set(input.key,createLocalIndex(input.paragraphs));}const index=indexes.get(input.key);if(!index)throw new Error('index-missing');self.postMessage({id:input.id,result:retrieveEvidence(index,input.question,input.selected,input.anchor,input.boundary)});}catch{self.postMessage({id:input.id,error:'本地检索未完成。'});}
};
