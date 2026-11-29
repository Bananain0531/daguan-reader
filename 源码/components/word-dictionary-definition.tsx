import type {ReaderDictionaryState} from './use-reader-dictionary';

export default function WordDictionaryDefinition({result,dictionaryName,imported,surfaceWord}:{result:ReaderDictionaryState;dictionaryName:string;imported:boolean;surfaceWord?:string}){
  const {definition,busy,error,headword,pos,confirmed}=result;
  const missing=confirmed
    ?`当前词典未收录本句对应的词条「${headword}」${pos?` (${pos})`:''}，可更换词典查询。`
    :imported?'当前词典未收录此词，请分析文中词义以匹配原形，或更换词典。':'内置词典未收录此词，可导入自定义词典或使用下方 AI 分析。';
  const showLemma=Boolean(confirmed&&headword&&(!surfaceWord||headword.toLowerCase()!==surfaceWord.toLowerCase()));
  return <section className="word-dictionary-card" aria-label="词典释义">
    <div className="word-dictionary-meta">
      <span className="definition-tag">{dictionaryName}</span>
      {definition?.phonetic&&<span className="phonetic" lang="en">{definition.phonetic}</span>}
      {confirmed&&pos&&<span className="dictionary-pos-badge" lang="en">{pos}</span>}
      {showLemma&&<span className="dictionary-lemma-badge" lang="en">词头 {headword}</span>}
    </div>
    <p className={`meaning ${!definition?.meaning&&!busy?'is-missing':''}`} role={error?'alert':busy?'status':undefined}>{busy?'正在查询…':error||definition?.meaning||missing}</p>
  </section>;
}
