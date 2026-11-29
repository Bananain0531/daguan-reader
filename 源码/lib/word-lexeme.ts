import {wordLexemeSchema,type WordLexeme,type DictionaryEntry} from './analysis-types';

type LexicalAnalysis={lexeme?:WordLexeme|null;modules:{label:string;items:{text?:string;entry?:DictionaryEntry}[]}[]};
export function normalizeContextualWordEntry(word:string,entry:DictionaryEntry):DictionaryEntry{
  const selected=word.trim().toLowerCase(),gloss=entry.gloss||'';
  if(!/^[a-z]+(?:['’\-][a-z]+)*$/.test(selected))return entry;
  // Correct an explicit contradiction in the model's own description. A
  // participle alone is not an adjective; passive and tense forms stay verbs.
  const participle=/(?:分词|participl)/i.test(gloss);
  const adjective=/(?:用作|作为|充当|当作|作|用为)[^。；;]{0,8}形容词|形容词(?:用法|性)|(?:used|acting|acts?|functions?)\s+(?:as\s+(?:an?\s+)?adjective|adjectivally)|adjectival\s+(?:past\s+|present\s+)?participle/i.test(gloss);
  const negated=/(?:不|非|不是|并非|并不|而非)[^。；;]{0,6}(?:作|形容词)|not\s+(?:an?\s+)?adjectiv/i.test(gloss);
  const possible=/(?:也|还|亦)?(?:可(?:以)?|可能|有时|通常|偶尔)[^。；;]{0,12}形容词|(?:can|may|sometimes)[^.;]{0,40}adjectiv/i.test(gloss);
  const adjectiveHere=/(?:本句|此处|这里|该句|当前用法)[^。；;]{0,20}形容词|(?:in this sentence|here)[^.;]{0,40}adjectiv/i.test(gloss);
  const verbHere=gloss.split(/[。；;]/).some(clause=>/(?:本句|此处|这里|该句|当前用法)[^。；;]{0,20}(?:被动|作动词|动词用法|谓语动词)/.test(clause)&&!/(?:不是|并非|并不|不属于)[^。；;]{0,6}(?:被动|作动词|动词)/.test(clause));
  if(participle&&adjective&&!negated&&!verbHere&&(!possible||adjectiveHere)&&(entry.headword.toLowerCase()!==selected||entry.pos!=='adj.'))return {...entry,headword:selected,pos:'adj.',gloss:`本句 ${selected} 为分词形容词。`};
  return entry;
}
export function normalizeContextualWordAnalysis<T extends LexicalAnalysis>(word:string,analysis:T):T{
  let changed=false;
  const modules=analysis.modules.map(module=>module.label!=='原形与词性'?module:{...module,items:module.items.map(item=>{
    if(!item.entry)return item;const entry=normalizeContextualWordEntry(word,item.entry);
    if(entry===item.entry)return item;changed=true;
    return {...item,entry,...(item.text!==undefined?{text:[entry.headword,entry.pos,entry.gloss].filter(Boolean).join(' ')}:{})};
  })});
  if(!changed)return analysis;
  const normalized={...analysis,modules,lexeme:undefined};
  return {...normalized,lexeme:wordLexemeFromAnalysis(normalized)} as T;
}
export function wordLexemeFromAnalysis(analysis?:LexicalAnalysis,word=''):WordLexeme|null{
  if(!analysis)return null;
  if(word){const normalized=normalizeContextualWordAnalysis(word,analysis);if(normalized!==analysis)return normalized.lexeme??null;}
  if(analysis.lexeme!==undefined)return analysis.lexeme;
  const forms=analysis.modules.filter(module=>module.label==='原形与词性').flatMap(module=>module.items);
  if(!forms.length)return null;
  const parsed=forms.map(item=>wordLexemeSchema.safeParse(item.entry&&{headword:item.entry.headword,pos:item.entry.pos}));
  if(parsed.some(value=>!value.success))return null;
  const values=parsed.flatMap(value=>value.success?[value.data]:[]);
  return values.every(value=>value.headword===values[0].headword&&value.pos===values[0].pos)?values[0]:null;
}
export function wordLexemeResolved(analysis?:LexicalAnalysis,word=''):boolean{
  return !!analysis&&(analysis.lexeme!==undefined||wordLexemeFromAnalysis(analysis,word)!==null);
}
