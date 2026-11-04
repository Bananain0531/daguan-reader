import type {ReaderDictionaryState} from './use-reader-dictionary';

export default function WordDictionaryDefinition({result,dictionaryName,imported}:{result:ReaderDictionaryState;dictionaryName:string;imported:boolean}){
  const {definition,busy,error,headword,pos,confirmed}=result;
  const missing=confirmed
    ?`当前词典未收录本句对应的词条「${headword}」${pos?` (${pos})`:''}，可更换词典查询。`
    :imported?'当前词典未收录此词，请分析文中词义以匹配原形，或更换词典。':'内置词典未收录此词。你可以导入自己的词典查询。';
  return <section aria-label="词典释义">
    <p className="phonetic">{definition?.phonetic||'词典释义'}</p>
    <span className="definition-tag">{dictionaryName}</span>
    {confirmed&&<p className="dictionary-headword"><strong lang="en">{headword}</strong>{pos&&<span lang="en">{pos}</span>}</p>}
    <p className="meaning" role={error?'alert':busy?'status':undefined}>{busy?'正在查询…':error||definition?.meaning||missing}</p>
  </section>;
}
