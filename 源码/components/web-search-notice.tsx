import type {AnalysisResult} from '@/lib/analysis-types';

/** Show an actionable fallback only; successful provenance is carried by the result/source label. */
export default function WebSearchNotice({result}:{result:AnalysisResult}){
  if(result.webSearch?.status!=='unavailable')return null;
  return <p className="analysis-help" role="status">{result.webSearch.message}</p>;
}
