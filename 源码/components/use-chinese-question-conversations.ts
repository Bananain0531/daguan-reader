import {useCallback, useLayoutEffect, useRef, useState} from 'react';
import {
  activeReadingConversation, addReadingConversation, createReadingConversations, deleteReadingConversation,
  renameReadingConversation, selectReadingConversation, updateReadingConversation, type ReadingConversations,
} from '@/lib/reading-conversations';
import {runChineseAnalysis} from '@/lib/chinese-analysis-client';
import type {ChinesePosition, ChineseRange} from '@/lib/chinese-types';
import type {ChineseContentTurn, ChineseStoppedAnswer} from './chinese-content-panel';
import type {ChatQuote} from './question-source';
import {appendReadingActivity,restoreReadingActivity,type ReadingActivityEntry} from './reading-answer-activity';

type ChineseQuestion = {
  turns: ChineseContentTurn[];
  draft: string;
  selection: ChineseRange | null;
  chatQuote?: ChatQuote | null;
  interrupted?: ChineseStoppedAnswer;
  error?: string;
};
export type ChineseConversations = ReadingConversations<ChineseQuestion>;
const emptyQuestion = (): ChineseQuestion => ({turns: [], draft: '', selection: null, chatQuote: null});

export function restoreChineseConversations(saved?: {
  conversations?: ChineseConversations; messages?: ChineseContentTurn[]; question?: string; selected?: ChineseRange | null;
  contentView?: string; stopped?: ChineseStoppedAnswer;
}): ChineseConversations {
  const conversations = saved?.conversations;
  if (conversations && Array.isArray(conversations.threads) && conversations.threads.length &&
      conversations.threads.every(thread => typeof thread?.id==='string' && Array.isArray(thread.data?.turns))) {
    const threads = conversations.threads.map(thread => ({...thread,data:{...thread.data,
      turns:thread.data.turns.map(turn=>({...turn,activity:restoreReadingActivity(turn.activity)})),
      ...(thread.data.interrupted?{interrupted:{...thread.data.interrupted,activity:restoreReadingActivity(thread.data.interrupted.activity)},
        ...(!thread.data.draft?{draft:thread.data.interrupted.question}:{})}:{})}}));
    const activeId=threads.some(thread => thread.id===conversations.activeId) ? conversations.activeId : threads[0].id;
    const known=new Set(threads.flatMap(thread=>thread.data.turns.map(turn=>turn.id)));
    const legacy=(saved?.messages||[]).filter(turn=>turn?.result&&!known.has(turn.id)).map(turn=>({...turn,activity:restoreReadingActivity(turn.activity)}));
    return {activeId,threads:threads.map(thread=>thread.id===activeId&&legacy.length?{...thread,data:{...thread.data,turns:[...legacy,...thread.data.turns]}}:thread)};
  }
  const turns = (Array.isArray(saved?.messages) ? saved.messages : []).filter(turn => turn?.result).map(turn=>({...turn,activity:restoreReadingActivity(turn.activity)}));
  return createReadingConversations({
    turns, draft: saved?.question || (saved?.stopped?.view==='question' && saved.stopped.question) || '', selection: saved?.contentView === 'question' ? saved.selected ?? null : null,
    interrupted: saved?.stopped?.view === 'question' ? {...saved.stopped,activity:restoreReadingActivity(saved.stopped.activity)} : undefined,
  }, turns[0]?.question);
}

export function useChineseQuestionConversations(owner: string, bookId: string | undefined, revision: string | undefined, saveNow: () => void) {
  const [store, setStore] = useState<ChineseConversations>(() => createReadingConversations(emptyQuestion()));
  const current = useRef(store);
  const requests = useRef(new Map<string, AbortController>());
  const commit = useCallback((next: ChineseConversations, immediate = true) => {
    if (current.current === next) return;
    current.current = next;
    setStore(next);
    if (immediate) saveNow();
  }, [saveNow]);
  const restore = useCallback((saved: ChineseConversations) => commit(saved, false), [commit]);
  const change = useCallback((id: string, edit: (data: ChineseQuestion) => ChineseQuestion, title?: string, immediate = true) => {
    commit(updateReadingConversation(current.current, id, edit, title), immediate);
  }, [commit]);
  const stop = useCallback((id: string) => {
    const request = requests.current.get(id);
    if (!request) return;
    request.abort();requests.current.delete(id);
    change(id, data => ({...data, draft: data.draft || data.interrupted?.question || ''}));
  }, [change]);
  const stopAll = useCallback(() => {
    for (const id of requests.current.keys()) stop(id);
  }, [stop]);
  useLayoutEffect(() => {
    const jobs = requests.current;
    return () => {for (const request of jobs.values()) request.abort();jobs.clear();};
  }, [owner, bookId, revision]);

  const thread = activeReadingConversation(store);
  async function send(position: ChinesePosition, scope: 'read' | 'chapter' | 'book', chapter: number, kind?:'book'|'chapter'|'depth') {
    const {id, data} = activeReadingConversation(current.current);
    const summary=kind==='book'||kind==='chapter';
    const question = kind==='book'?'请总结全书的主要内容。':kind==='chapter'?'请总结当前阅读章节。':kind==='depth'?'请结合上下文，深入解读这段原文的含义与作用。':data.draft.trim();
    const selection = summary?null:data.selection;
    const chatQuote = summary||kind==='depth'?null:(data.chatQuote??null);
    if (!bookId || !revision || !question || requests.current.has(id)) return;
    const request = new AbortController();
    requests.current.set(id, request);
    change(id, value => ({...value, draft: kind?value.draft:'', chatQuote: kind?value.chatQuote:null, error: undefined, interrupted: {question, text: '', view: 'question'}}), question);
    let activity:ReadingActivityEntry[]=[];
    const modelQuestion = chatQuote ? `【引用此前${chatQuote.role==='user'?'我的提问':'AI的回答'}】：“${chatQuote.text.slice(0,800)}”\n追问：${question}`.slice(0,2000) : question;
    try {
      const result = await runChineseAnalysis({
        bookId, contentRevision: revision, action: summary?'summarize':kind==='depth'?'explain':'question', question: modelQuestion, position, scope,
        ...(summary?{summaryScope:kind as 'book'|'chapter',summaryReadOnly:scope==='read'}:{}),
        ...(selection ? {selection} : {}),
        history: data.turns.slice(-8).map(turn => ({
          question: [turn.question, turn.chatQuote ? `当时引用的${turn.chatQuote.role==='user'?'提问':'回答'}：${turn.chatQuote.text}` : ''].filter(Boolean).join('\n').slice(0,2000),
          answer: [turn.result.primary, ...turn.result.sections.map(section => section.content)].join('\n'),
          scopeKey: turn.result.scopeKey,
        })),
      }, {
        signal: request.signal,
        onActivity:event=>{
          if(requests.current.get(id)!==request||request.signal.aborted)return;
          activity=appendReadingActivity(activity,event);
          change(id,value=>({...value,interrupted:{question,text:value.interrupted?.text||'',view:'question',activity}}),undefined,false);
        },
        onPrimary: text => {
          if (requests.current.get(id) === request) change(id, value => ({
            ...value, interrupted: {question, text: text || '', view: 'question',activity},
          }), undefined, false);
        },
      }, owner);
      if (requests.current.get(id) !== request) return;
      const turn: ChineseContentTurn = {id: crypto.randomUUID(), question, result, view: 'question', chapter, activity, ...(selection ? {selection} : {}), ...(chatQuote ? {chatQuote} : {})};
      requests.current.delete(id);
      change(id, value => ({
        ...value, turns: [...value.turns, turn], interrupted: undefined,
        selection: !summary&&value.selection === selection ? null : value.selection,
      }));
    } catch (error) {
      if (requests.current.get(id) !== request) return;
      requests.current.delete(id);
      change(id, value => ({
        ...value, draft: value.draft || question, interrupted: undefined,
        error: error instanceof Error ? error.message : '提问未完成，请重试。',
      }));
    }
  }
  const updateActive = (edit: (data: ChineseQuestion) => ChineseQuestion, immediate = true) => change(current.current.activeId, edit, undefined, immediate);
  return {
    store, current, thread, busy: requests.current.has(thread.id), send, stopAll, restore,
    setDraft: (draft: string) => updateActive(data => ({...data, draft}), false),
    setSelection: (selection: ChineseRange | null) => updateActive(data => ({...data, selection, error: undefined})),
    setChatQuote: (chatQuote: ChatQuote | null) => updateActive(data => ({...data, chatQuote, error: undefined})),
    clearInterrupted: () => updateActive(data => ({...data, interrupted: undefined})),
    stop: () => stop(current.current.activeId),
    clear: () => {stop(current.current.activeId);updateActive(data => ({...data, turns: [], error: undefined, interrupted: undefined}));},
    menu: {
      onSelect: (id: string) => commit(selectReadingConversation(current.current, id)),
      onCreate: () => commit(addReadingConversation(current.current, emptyQuestion())),
      onRename: (id: string, title: string) => commit(renameReadingConversation(current.current, id, title)),
      onDelete: (id: string) => {stop(id);commit(deleteReadingConversation(current.current, id, emptyQuestion));},
    },
  };
}
