export type ResearchSentenceLink={id:string;blockId:string;source:string;target:string;index:number};
/** Segments include all punctuation and whitespace, so joining never changes source offsets. */
export function researchSentences(text:string):string[] {
  if(!text)return [];
  // PDF visual line breaks are not sentence endings. Keep the same UTF-16
  // length while segmenting, then recover the exact canonical source slice.
  if(typeof Intl!=='undefined'&&'Segmenter' in Intl)return Array.from(new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(text.replace(/[\r\n]/g,' ')),part=>text.slice(part.index,part.index+part.segment.length));
  return text.match(/[^.!?。！？]+[.!?。！？]+[\s”’"']*|[^.!?。！？]+$/gu)??[text];
}
/** Legacy caches contain paragraphs only. Unequal sentence counts stay grouped;
 * do not invent one-to-one alignment where the translation merged a sentence. */
export function researchSentenceLinks(block:{id:string;text:string;translation?:string;translationStale?:boolean;metadata?:boolean}):ResearchSentenceLink[] {
  const source=researchSentences(block.text),target=researchSentences(block.translation??'');
  if(block.metadata||block.translationStale||target.length&&source.length!==target.length)return [{id:block.id+':s0',blockId:block.id,source:block.text,target:block.translation??'',index:0}];
  return source.map((text,index)=>({id:block.id+':s'+index,blockId:block.id,source:text,target:target[index]??'',index}));
}
