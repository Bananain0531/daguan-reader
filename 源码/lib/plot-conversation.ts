import {PLOT_CONVERSATION_LIMITS, type AnalysisRequest, type AnalysisResult, type PlotConversationMessage} from './analysis-types';

// Only a bounded tail travels with a request. The reading session owns the
// visible conversation; no server conversation record or browser storage is used.
export function boundPlotConversation(messages: readonly PlotConversationMessage[]): PlotConversationMessage[] {
  const bounded: PlotConversationMessage[] = [];
  let remaining = PLOT_CONVERSATION_LIMITS.total;
  for (const message of messages.slice(-PLOT_CONVERSATION_LIMITS.messages).reverse()) {
    const content = message.content.trim().slice(0, Math.min(PLOT_CONVERSATION_LIMITS[message.role], remaining));
    if (!content) continue;
    bounded.unshift({role: message.role, content});
    remaining -= content.length;
    if (!remaining) break;
  }
  // A clipped oldest answer without its question is less useful for resolving
  // a follow-up and can make an otherwise unrelated topic look authoritative.
  while (bounded[0]?.role === 'assistant') bounded.shift();
  return bounded;
}

type ConversationRequest = Pick<AnalysisRequest, 'task' | 'settings' | 'conversation'>;
export function plotConversationForRequest(request: ConversationRequest): PlotConversationMessage[] {
  if (request.task !== 'question') return [];
  const history = request.settings.spoilerFree
    ? (request.conversation || []).filter(message => message.role === 'user')
    : request.conversation || [];
  // Earlier assistant answers may contain later revelations. In spoiler-free
  // mode only reader questions may supply names/topics, never factual evidence.
  return boundPlotConversation(history);
}

export function plotRetrievalQuestion(request: ConversationRequest & Pick<AnalysisRequest, 'question'>): string | undefined {
  if (request.task !== 'question') return request.question;
  const earlier = plotConversationForRequest(request).filter(message => message.role === 'user').slice(-3).reverse()
    .map(message => message.content.slice(0, 400));
  return earlier.length
    ? `本次问题：${request.question || ''}\n先前问题（仅用于理解话题，不是事实依据）：\n${earlier.join('\n')}`
    : request.question;
}

export function plotConversationAnswer(result: Pick<AnalysisResult, 'primary' | 'contextAnswer' | 'modules'>): string {
  return [result.primary, result.contextAnswer, ...result.modules.map(module =>
    `${module.label}：${module.items.map(item => item.text).join('；')}`)]
    .filter(Boolean).join('\n').trim().slice(0, PLOT_CONVERSATION_LIMITS.assistant);
}
