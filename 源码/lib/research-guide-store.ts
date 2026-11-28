import {localRecordsTransaction} from './local-data/database';
import {researchPaperKey} from './local-data/research';
import type {ResearchCloudPaper} from './research-cloud-types';
import {mergeResearchGuide, researchGuideKey, researchGuideSchema, type ResearchGuide} from './research-guide';

export async function saveResearchGuide(owner: string, paperId: string, guide: ResearchGuide, signal: AbortSignal): Promise<ResearchGuide> {
  signal.throwIfAborted();
  const parent = researchPaperKey(paperId), key = researchGuideKey(paperId);
  const incoming = researchGuideSchema.parse(guide);
  return localRecordsTransaction(owner, [parent, key], records => {
    signal.throwIfAborted();
    const paper = records.get(parent) as ResearchCloudPaper | undefined;
    if (!paper) throw new Error('文献已从当前资料库移除。');
    if (paper.pageCount && paper.pageCount !== incoming.pageCount) throw new Error('科研导读与原始 PDF 的页数不符。');
    const parsed = researchGuideSchema.safeParse(records.get(key));
    const current = parsed.success ? parsed.data : undefined;
    const result = mergeResearchGuide(current, incoming);
    return {changes: result === current ? new Map() : new Map([[key, result]]), result};
  });
}
