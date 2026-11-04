"use client";
import {useAIWordDictionary,type AIWordDictionaryProps} from './use-ai-word-dictionary';
import {Button} from './ui/button';

export default function AIWordDictionary(props:AIWordDictionaryProps){
  const {headword,result,error,busy,retry}=useAIWordDictionary(props);
  return <section className="analysis-module ai-word-dictionary" aria-label="AI词典释义" aria-busy={busy}>
    <h4>AI词典释义</h4>
    {headword&&<div className="dictionary-entry-head"><strong lang="en">{headword}</strong></div>}
    {props.mode==='demo'?<p className="analysis-help">示例模式暂不提供 AI 词典释义。</p>
      :!headword?<p className="analysis-help">确认原形后可查看常见词义。</p>
      :busy?<p className="analysis-help" role="status">正在查询常见词义…</p>
      :error?<><p className="analysis-help" role="alert">{error}</p><Button type="button" variant="outline" size="sm" onClick={retry}>重试词典查询</Button></>
      :result?.groups.length?<><p className="analysis-help">常见词义</p><ul className="dictionary-entries">{result.groups.map(group=><li key={group.pos}><div className="dictionary-entry"><span className="dictionary-pos" lang="en">{group.pos}</span><p>{group.meanings.join('；')}</p></div></li>)}</ul></>
      :<p className="analysis-help">暂未能确认这个词条的常见释义。</p>}
  </section>;
}
