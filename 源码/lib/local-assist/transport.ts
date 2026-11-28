import {localConnectionInfo, localProviderConfig, type AssistModelSnapshot} from './connection';
import {readAISettings} from './settings';
import {dispatchAssist} from './dispatch';
import {localGet, localSet, activeLocalWorkspace} from '../local-data/database';
import {hashContent} from '../content-index';
import {defaultAnalysisSettings, analysisSettingsSchema, type AnalysisSettings} from '../analysis-types';
import type {ProviderActivity} from './provider-activity';
import {assistSelectionScope} from './selection-scope';
import type {AISelectionScope} from './connections';
import {backgroundCacheIdentity} from './reading-background-evidence';

export type AssistFetchOptions={scope?:AISelectionScope;snapshot?:AssistModelSnapshot;background?:boolean};

export async function localAssistSettingsRequest(workspace: string, signal?: AbortSignal | null, nextSettings?: AnalysisSettings, scope:AISelectionScope='translation') {
  signal?.throwIfAborted();
  const connection = await localConnectionInfo(workspace, signal, scope);
  if (nextSettings) {
    const settings = analysisSettingsSchema.parse(nextSettings);
    await localSet(workspace, 'assist:settings', settings);
    return {settings, connection};
  }
  const saved = analysisSettingsSchema.safeParse(await localGet(workspace, 'assist:settings'));
  return {settings: saved.success ? saved.data : defaultAnalysisSettings, connection};
}

/** Keep preprocessing paused while interactive streams are being read. */
export async function assistFetch(payload: Record<string, unknown>, init: RequestInit = {}, workspace = activeLocalWorkspace(), onActivity?: (activity:ProviderActivity)=>void, options:AssistFetchOptions={}) {
  const task = String(payload.task);
  const interactive = !options.background && task !== 'preprocess' && task !== 'research-identity';
  if (interactive && typeof window !== 'undefined') window.dispatchEvent(new Event('transight-assist-start'));
  let ended = false;
  function finish() {
    if (ended) return;
    ended = true;
    if (interactive && typeof window !== 'undefined') window.dispatchEvent(new Event('transight-assist-end'));
  }

  try {
    init.signal?.throwIfAborted();
    const settings = options.snapshot?.settings ?? await readAISettings(workspace);
    const input = payload.input as {bookId?: unknown; documentId?: unknown;visualPages?:unknown[];visualSource?:string} | undefined;
    const id = payload.bookId ?? input?.bookId ?? input?.documentId;
    const scope=options.scope??options.snapshot?.scope??assistSelectionScope(payload);
    if(options.snapshot&&options.snapshot.scope!==scope)throw new Error('AI 任务与配置范围不一致。');
    const configuration = await localProviderConfig(workspace, task, typeof id === 'string' ? id : undefined, settings, onActivity,scope,options.snapshot);
    // A chat model consumes previously prepared image evidence. Its own model
    // identity must not be mistaken for the model that created that evidence.
    const visualConfiguration=task==='research'&&input?.visualPages?.length&&input.visualSource!=='saved-guide'
      ? await localProviderConfig(workspace,'research-document',typeof id==='string'?id:undefined,undefined,undefined,'research-preprocess',scope==='research-preprocess'?options.snapshot:undefined)
      : undefined;
    const cacheKey = task === 'reading' || task === 'dictionary'
      ? 'assist:result:' + await hashContent({...payload,...(payload.backgroundEvidence?{backgroundEvidence:backgroundCacheIdentity(payload.backgroundEvidence)}:{}), stream: false, revision: configuration.revision})
      : null;
    if (cacheKey) {
      const cached = await localGet<{result: Record<string, unknown>}>(workspace, cacheKey);
      init.signal?.throwIfAborted();
      if (cached?.result) {
        finish();
        return Response.json({result: {...cached.result, cached: true}});
      }
    }
    init.signal?.throwIfAborted();
    const response = await dispatchAssist(payload, workspace, configuration, init.signal,visualConfiguration);
    if (!response.body) {
      finish();
      return response;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let saved = '';
    let bytes = 0;

    async function save() {
      if (!cacheKey || !response.ok || bytes > 1_000_000) return;
      try {
        let result: unknown;
        for (const line of saved.split('\n')) {
          if (line.trim()) {
            const value = JSON.parse(line) as {result?: unknown};
            if (value.result) result = value.result;
          }
        }
        if (result) await localSet(workspace, cacheKey, {result});
      } catch {
        // Optional cache writes must never suppress a received answer.
      }
    }

    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) {
            saved += decoder.decode();
            await save();
            finish();
            controller.close();
            return;
          }
          if (cacheKey && bytes <= 1_000_000) {
            bytes += next.value.byteLength;
            if (bytes <= 1_000_000) saved += decoder.decode(next.value, {stream: true});
          }
          controller.enqueue(next.value);
        } catch (error) {
          finish();
          controller.error(error);
        }
      },
      async cancel() {
        finish();
        await reader.cancel();
      },
    });
    return new Response(body, {status: response.status, statusText: response.statusText, headers: response.headers});
  } catch (error) {
    finish();
    throw error;
  }
}
