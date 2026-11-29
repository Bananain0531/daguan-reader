import type {ReaderBook} from '../sample-book';
import type {Boundary} from './retrieval-core';

export type LocalIndexShelf = 'english' | 'chinese';
export type LocalIndexSource = {chapter:number;paragraph:number;start:number;end:number;text:string};
export type BookLocalIndexStatus = {
  version:1;shelf:LocalIndexShelf;bookId:string;title:string;revision:string;modelRevision:string;
  status:'queued'|'indexing'|'waiting-model'|'embedding'|'paused'|'ready'|'error';
  lexicalReady:boolean;lexicalChunks:number;completed:number;total:number;vectorChunks:number;
  startedAt:number;updatedAt:number;completedAt?:number;
  timings:{lexicalMs:number;embeddingMs:number;modelMs:number;wallMs:number};error?:string;
};
export type LocalIndexQuery = {owner:string;book:ReaderBook;shelf:LocalIndexShelf;question:string;chapter?:number;preferredChapters?:readonly number[];extraTerms?:readonly string[];boundary?:Boundary;anchor?:Boundary;signal?:AbortSignal};
export type LocalIndexEvidence = {sources:LocalIndexSource[];semanticUsed:boolean;lexicalReady:boolean;indexReady:boolean;elapsedMs:number};
export type LocalIndexSpan = Omit<LocalIndexSource,'text'>;
export type LexicalEntry = LocalIndexSpan & {terms:Array<[string,number]>;length:number;information:boolean};
export type LexicalShard = {version:1;entries:LexicalEntry[]};
export type VectorShard = {version:1;modelRevision:string;spans:LocalIndexSpan[];vectors:ArrayBuffer;paragraphCount:number};
export type LocalIndexTask = BookLocalIndexStatus & {lexicalKeys:string[];vectorKeys:string[];nextBatch:number;runId?:string;leaseUntil?:number};
