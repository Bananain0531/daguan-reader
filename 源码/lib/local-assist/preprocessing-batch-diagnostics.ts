import type {ReaderBook} from '../sample-book';
import {localGet} from '../local-data/database';
import {PREPROCESS_VERSION, type SceneParseIssue} from './preprocessing-core';
import type {PreparedBook, PreprocessTask} from './preprocessing';

const issueMessages:Record<SceneParseIssue['code'],string>={
  'invalid-response':'本批结果未完整返回。',
  'empty-scenes':'未返回可核对的场景记录。',
  'too-many-scenes':'返回的场景数量超出校验范围。',
  'invalid-scene':'场景记录格式不符合要求。',
  'invalid-summary':'场景摘要缺失或长度不符合要求。',
  'invalid-source':'场景引用的原文位置无法核对。',
  'missing-quotes':'场景缺少可核对的引文。',
  'invalid-quote':'场景引文与原文无法匹配。',
};
export type PreprocessBatchDiagnostic={
  batchNumber:number;chapterNumber:number;chapterTitle:string;
  status:'partial'|'failed';attempts:number|null;
  issues:Array<{code:SceneParseIssue['code'];message:string}>;
};

/** Read-only product view: never return source text, quotes, model errors or credentials. */
export async function readPreprocessBatchDiagnostics(owner:string,book:ReaderBook,prepared:PreparedBook,task:Pick<PreprocessTask,'revision'|'spec'>):Promise<PreprocessBatchDiagnostic[]>{
  if(task.revision!==prepared.revision||task.spec!==PREPROCESS_VERSION)return [];
  const diagnostics:PreprocessBatchDiagnostic[]=[];
  for(const [index,batch] of prepared.batches.entries()){
    const value=await localGet<Record<string,unknown>>(owner,'preprocess:batch:'+task.revision+':'+task.spec+':'+batch.id);
    if(!value||value.revision!==prepared.revision||!(value.status==='partial'||value.status==='failed'||Array.isArray(value.pendingSourceIds)&&value.pendingSourceIds.length))continue;
    const codes=new Set<SceneParseIssue['code']>();
    for(const issue of Array.isArray(value.issues)?value.issues:[]){
      const candidate=issue&&typeof issue==='object'?(issue as {code?:unknown}).code:undefined;
      codes.add(typeof candidate==='string'&&Object.prototype.hasOwnProperty.call(issueMessages,candidate)?candidate as SceneParseIssue['code']:'invalid-response');
    }
    if(!codes.size)codes.add('invalid-response');
    const title=book.chapters[batch.chapter]?.title;
    diagnostics.push({batchNumber:index+1,chapterNumber:batch.chapter+1,
      chapterTitle:typeof title==='string'?title.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,160):'',
      status:value.status==='partial'?'partial':'failed',
      attempts:typeof value.attempts==='number'&&Number.isSafeInteger(value.attempts)&&value.attempts>=0?value.attempts:null,
      issues:[...codes].map(code=>({code,message:issueMessages[code]})),
    });
  }
  return diagnostics;
}
