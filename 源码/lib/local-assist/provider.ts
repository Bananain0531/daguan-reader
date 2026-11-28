import {AnalysisError, MissingAIKeyError} from '../analysis-material';
import {usesPrivateDiskLibrary} from '../local-data/disk-library';
import {
  startProviderRequest, cancelProviderRequest, providerKeyStatus, providerAgentStatus,
  type CompletionRequest, type ProviderEvent,
} from '../../native-app/src/provider-ipc';
import {beginLedgerAttempt, settleLedgerAttempt, normalizeUsage, type LedgerCompletion} from './ledger';
import {modelSchema, type AISettings} from './settings';
import {isAgentConnection,type AIConnection} from './connections';
import {createActivityReceiver,type ProviderActivity} from './provider-activity';

const messages: Record<string, [string, number]> = {
  forbidden: ['此窗口不能发起 AI 请求。', 403],
  'invalid-request': ['模型或本次请求的参数无效。', 400],
  'native-required': ['请在安装版大观阅读器中配置 API Key。', 503],
  'invalid-key': ['API Key 格式无效。', 400],
  'credential-store': ['Windows 凭据存储暂不可用。', 503],
  timeout: ['AI 响应超时。用量可能尚未确认。', 504],
  cancelled: ['本次 AI 请求已取消。', 504],
  'response-too-large': ['AI 的响应超过本次读取上限。', 502],
  'output-backpressure': ['本地 AI 输出暂时拥堵，已保留完成的批次，请稍后继续。', 503],
  interrupted: ['AI 的响应中断。用量可能尚未确认。', 502],
  busy: ['本机 AI 请求队列已满，请稍后重试。', 429],
  'agent-unavailable':['未找到官方客户端，请先安装后刷新。',503],
  'agent-signed-out':['登录已失效，请在 AI 连接中重新登录。',401],
  'agent-failed':['智能体未完成本次请求，请重试。',502],
  'rate-limited':['当前模型请求过于频繁，请稍后重试。',429],
  'usage-limit-exceeded':['当前账号的模型用量已达上限，请查看服务商额度或切换连接。',429],
  'request-budget-exceeded':['本次智能体会话的处理预算已达上限，请缩小问题范围后重试。',429],
  'context-too-long':['本次提交的材料超过模型上下文上限，请缩小范围后重试。',413],
  'service-busy':['模型服务暂时繁忙，请稍后重试。',503],
  'preview-agent-unavailable':['本地 ChatGPT 连接服务暂不可用，请重新启动预览后重试。',503],
  'unsupported-platform':['此连接目前仅支持 Windows 安装版。',503],
  'unsupported-capability':['当前模型不支持图片，请选择支持图片的模型。',400],
};

export function providerError(code: unknown) {
  if (code === 'missing-key') return new MissingAIKeyError();
  if (code === 'credential-store' && usesPrivateDiskLibrary()) {
    return new AnalysisError('本机安全存储暂不可用。', 503);
  }
  const known = typeof code === 'string' ? messages[code] : undefined;
  const [message, status] = known || ['暂时无法连接 AI，请检查网络后重试。', 502];
  return Object.assign(new AnalysisError(message, status),{code:known?code:'unavailable'});
}

export function createProviderObserver() {
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;
  let providerId: string | null = null;
  let model: string | null = null;
  let usage: LedgerCompletion['usage'] = null;

  function inspect(text: string) {
    if (text.trim() === '[DONE]') {
      done = true;
      return;
    }
    try {
      const data = JSON.parse(text) as Record<string, unknown>;
      if (typeof data.id === 'string') providerId = data.id;
      if (typeof data.model === 'string') model = data.model;
      if (data.usage !== null && data.usage !== undefined) usage = normalizeUsage(data.usage);
    } catch {
      // The task parser reports malformed responses. Keep only known usage.
    }
  }

  function consumeRecords() {
    let boundary: RegExpExecArray | null;
    while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
      const record = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary[0].length);
      const data = record.split(/\r?\n/)
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart()).join('\n');
      if (data) inspect(data);
    }
  }

  return {
    get done() { return done; },
    push(bytes: Uint8Array, sse: boolean) {
      buffer += decoder.decode(bytes, {stream: true});
      if (sse) consumeRecords();
    },
    finish(sse: boolean, requestId: string | null, transportStatus: LedgerCompletion['status']): LedgerCompletion {
      buffer += decoder.decode();
      if (sse) {
        consumeRecords();
      } else if (buffer.trim()) {
        inspect(buffer);
      }
      return {
        status: transportStatus === 'completed' && sse && !done ? 'unknown' : transportStatus,
        returnedModel: model, requestId: requestId ?? providerId, usage,
      };
    },
  };
}

export const LEDGER_WRITE_FAILED = 'transight-ai-ledger-write-failed';
type RequestOptions = {workspace: string; settings: AISettings; task: string; logicalTaskId: string; bookId?: string;connection?:AIConnection;onActivity?:(activity:ProviderActivity)=>void};

export async function nativeCompletion(body: CompletionRequest, signal: AbortSignal | undefined, options: RequestOptions): Promise<Response> {
  signal?.throwIfAborted();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new AnalysisError('联网后可发起新的 AI 请求。', 503);
  const connection=options.connection;
  const configured = await (connection&&isAgentConnection(connection)?providerAgentStatus(connection.kind).then(s=>s.authenticated):providerKeyStatus(connection?.id)).catch(error => { throw providerError(error); });
  if (!configured) throw providerError(connection&&isAgentConnection(connection)?'agent-signed-out':'missing-key');
  const model = modelSchema.safeParse(body.model);
  if (!connection&& !model.success) throw providerError('invalid-request');
  const attemptId = crypto.randomUUID();
  try {
    await beginLedgerAttempt(options.workspace, options.settings, attemptId, options.logicalTaskId, options.task, options.bookId,connection);
  } catch {
    throw new AnalysisError('无法保存 AI 用量账本，请检查资料库写入权限。', 503);
  }

  return new Promise((resolve, reject) => {
    let stream: ReadableStreamDefaultController<Uint8Array>;
    let cancelled = false;
    let readerReleased = false;
    let started = false;
    let finished = false;
    let status: number | undefined;
    let deferredResponse: Response | undefined;
    let sse = false;
    let requestId: string | null = null;
    const observer = createProviderObserver();
    const activity = createActivityReceiver(options.onActivity);
    const cancel = () => {
      if (finished || observer.done) return;
      cancelled = true;
      void cancelProviderRequest(attemptId).catch(() => {});
    };
    const readable = new ReadableStream<Uint8Array>({
      start(controller) { stream = controller; },
      cancel() {readerReleased = true; cancel();},
    });

    async function finish(error: unknown = null, ipcFailure = false) {
      if (finished) return;
      finished = true;
      signal?.removeEventListener('abort', cancel);
      const outcome = started || ipcFailure
        ? observer.finish(sse, requestId, status !== undefined && !(status >= 200 && status < 300) ? 'rejected'
          : error === 'cancelled' || cancelled ? 'cancelled' : error ? 'unknown' : 'completed')
        : null;
      try {
        await settleLedgerAttempt(options.workspace, attemptId, outcome);
      } catch {
        if (typeof window !== 'undefined') window.dispatchEvent(new Event(LEDGER_WRITE_FAILED));
      }
      if (status === undefined) {
        reject(providerError(error ?? 'interrupted'));
      } else if (readerReleased) {
        // Task parsers release their reader as soon as they consume [DONE].
        // The provider terminal arrives later; settle its ledger without
        // closing a stream that the consumer has already cancelled.
      } else if (!cancelled) {
        if (error) stream.error(providerError(error));
        else stream.close();
      } else {
        // Signal-driven cancellation must also wake a reader waiting for bytes.
        try { stream.error(providerError('cancelled')); } catch { /* Reader already closed. */ }
      }
      if (deferredResponse) resolve(deferredResponse);
    }

    function receive(event: ProviderEvent) {
      if (finished) return;
      switch (event.type) {
        case 'started':
          started = true;
          if (cancelled) void cancelProviderRequest(attemptId).catch(() => {});
          break;
        case 'headers': {
          status = event.status;
          sse = event.contentType === 'text/event-stream';
          requestId = event.requestId;
          const headers = new Headers({'Content-Type': event.contentType});
          if (event.retryAfter) headers.set('Retry-After', event.retryAfter);
          // Resolve rejected HTTP requests only after closing the attempt in finish().
          const response = new Response(
            [204, 205, 304].includes(status) ? null : readable, {status, headers},
          );
          if (response.ok) resolve(response);
          else deferredResponse = response;
          break;
        }
        case 'chunk': {
          const bytes = Uint8Array.from(event.bytes);
          observer.push(bytes, sse);
          if (!cancelled && !readerReleased) {
            try { stream.enqueue(bytes); } catch { /* Reader released after terminal event. */ }
          }
          break;
        }
        case 'activity':
          if (!cancelled && !readerReleased && !observer.done && !signal?.aborted) activity(event);
          break;
        case 'finished':
          void finish(event.error);
          break;
      }
    }

    if (signal?.aborted) {
      void finish('cancelled');
      return;
    }
    signal?.addEventListener('abort', cancel, {once: true});
    void startProviderRequest(attemptId, body, receive).catch(error => finish(error || 'unavailable', true));
  });
}
