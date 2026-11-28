export type ReadingWebSource = {
  id:string; title:string; url:string; snippet:string; content?:string;
  fetchedAt:number; kind:'search'|'page'; truncated?:boolean;
};
export type ReadingWebResult = {
  status:'searched'|'cached'|'unavailable'; provider:'keenable'; query:string;
  sources:ReadingWebSource[]; message?:string;
};
export type ReadingWebRequest = {kind:'search';query:string;limit?:number}|{kind:'read';url:string};
export type ReadingWebWireResult = {query:string;sources:ReadingWebSource[]};
