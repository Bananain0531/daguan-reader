import {AnalysisError} from './analysis-material';
import {LibraryError} from './library-store';
import {libraryResponse} from './library-api';
import {TextStorageError} from './text-storage';
export async function readAnalysisJson(request: Request, maximumBytes = 12000): Promise<unknown> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new AnalysisError('请提交分析选项。', 415);
  const reader = request.body?.getReader(); if (!reader) throw new AnalysisError('请求为空。');
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > maximumBytes) {await reader.cancel(); throw new AnalysisError('分析请求过大。', 413);} chunks.push(next.value);}
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.length;}
  try {return JSON.parse(new TextDecoder().decode(bytes));} catch {throw new AnalysisError('分析选项无法读取。');}
}
export function analysisFailure(error: unknown) {
  if (error instanceof AnalysisError || error instanceof LibraryError || error instanceof TextStorageError) return libraryResponse({error: error.status === 401 ? '请先登录，再使用阅读助手。' : /requiredModuleIds|primaryReferences|grammar 已勾选|AI 总结缺少模块|字段格式不完整/.test(error.message)?'AI 返回的解释不完整，请重试；已完成的笔记会保留。':error.message}, error.status);
  console.error('Reading analysis failed', error);
  return libraryResponse({error: '阅读助手暂时无法连接，请稍后重试。'}, 503);
}
