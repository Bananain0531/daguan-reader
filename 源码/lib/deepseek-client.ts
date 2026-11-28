import {z} from 'zod/v3';
import {AnalysisError, MissingAIKeyError} from './analysis-material';
import type {CompletionImage, CompletionRequest} from '../native-app/src/provider-ipc';
import {DEEPSEEK_ENDPOINT, modelSchema} from './local-assist/settings';

export type DeepSeekConfig = {
  task?: CompletionRequest['task'];
  model: string;
  url?: string;
  provider?: 'platform' | 'custom';
  service?: string;
  cacheIdentity?: string;
  revision?: string;
  visionRevision?: string;
  owner?: string;
  thinking?: boolean;
  beforeRequest?: () => void;
  onTiming?: (phase: string, milliseconds: number) => void;
  onPrimary?: (text: string | null) => void;
  onUsage?: (usage: Record<string, unknown>) => void;
  request?: (body: CompletionRequest, signal?: AbortSignal) => Promise<Response>;
};

const completionSchema = z.object({
  choices: z.array(z.object({finish_reason: z.string(), message: z.object({content: z.string().nullable()})})).min(1),
});
const streamChunkSchema = z.object({
  choices: z.array(z.object({
    delta: z.object({content: z.string().nullable().optional()}),
    finish_reason: z.string().nullable().optional(),
  })),
});

// Only a fully closed first-field JSON string can be shown early.
export function completedPrimary(content: string): string | null {
  const match = content.match(/^\s*\{\s*"primary"\s*:\s*("(?:\\.|[^"\\])*")/);
  if (!match) return null;
  try {
    const value: unknown = JSON.parse(match[1]);
    return typeof value === 'string' && value.trim() && value.length <= 6000 ? value : null;
  } catch {
    return null;
  }
}

export class DeepSeekOutputError extends AnalysisError {
  readonly content?: string;
  constructor(public readonly kind: 'length' | 'json', content?: string) {
    super(kind === 'length' ? 'AI 输出未完整结束，请缩短内容并返回完整 JSON。' : 'AI 返回的 JSON 不完整，请重新生成完整 JSON。', 502);
    Object.defineProperty(this, 'content', {value: content, enumerable: false});
  }
}

function parseCompletionJSON(content: string): unknown {
  const text = content.trim();
  const fenced = /^```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```$/i.exec(text);
  const json = fenced ? fenced[1] : text;
  try {
    return JSON.parse(json);
  } catch (error) {
    // Models sometimes copy literal tabs and line breaks into a quoted PDF
    // caption. Escape only those characters inside otherwise closed strings.
    let quoted = false;
    let start = 0;
    const parts: string[] = [];
    for (let i = 0; i < json.length; i++) {
      const char = json[i];
      if (quoted && char === '\\') i++;
      else if (char === '"') quoted = !quoted;
      else if (quoted && (char === '\n' || char === '\r' || char === '\t')) {
        parts.push(json.slice(start, i), JSON.stringify(char).slice(1, -1));
        start = i + 1;
      }
    }
    if (!parts.length || quoted) throw error;
    parts.push(json.slice(start));
    return JSON.parse(parts.join(''));
  }
}

export class DeepSeekHTTPError extends AnalysisError {
  constructor(message: string, public readonly providerStatus: 401 | 402 | 403 | 429, public readonly retryAfterMs?: number) {
    super(message, providerStatus === 429 ? 429 : 502);
  }
}

export async function readDeepSeekStream(response: Response, onPrimary: (text: string) => void): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new AnalysisError('AI 服务返回内容为空，请重试。', 502);
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let wireBytes = 0;
  let finish = '';
  let done = false;
  let previewed = false;
  const frame = (record: string) => {
    const data = record.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data.trim() === '[DONE]') {
      done = true;
      return;
    }
    const value = JSON.parse(data) as Record<string, unknown>;
    if (value && typeof value === 'object' && 'usage' in value && !('choices' in value)) return;
    const chunk = streamChunkSchema.safeParse(value);
    if (!chunk.success) throw new AnalysisError('AI 服务的响应格式无法读取，请重试。', 502);
    const choice = chunk.data.choices[0];
    if (!choice) return;
    if (choice.finish_reason) finish = choice.finish_reason;
    content += choice.delta.content || '';
    if (content.length > 250000) throw new AnalysisError('AI 服务返回内容过长，请重试。', 502);
    const primary = !previewed && completedPrimary(content);
    if (primary) {
      previewed = true;
      onPrimary(primary);
    }
  };

  try {
    while (!done) {
      const next = await reader.read();
      if (next.done) break;
      wireBytes += next.value.byteLength;
      if (wireBytes > 2_000_000) throw new AnalysisError('AI 服务返回内容过长，请重试。', 502);
      buffer += decoder.decode(next.value, {stream: true});
      let boundary: RegExpExecArray | null;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        frame(buffer.slice(0, boundary.index));
        buffer = buffer.slice(boundary.index + boundary[0].length);
        if (done) break;
      }
      if (buffer.length > 262144) throw new AnalysisError('AI 服务的响应格式无法读取，请重试。', 502);
    }
    buffer += decoder.decode();
    if (!done && buffer.trim()) frame(buffer);
    if (!done) throw new AnalysisError('AI 服务的响应中断，请确认后重试。', 502);
    if (finish === 'length') throw new DeepSeekOutputError('length', content);
    if (finish !== 'stop' || !content.trim()) throw new AnalysisError('AI 服务未完成本次解析，请重试。', 502);
    return content;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function retryAfter(value: string | null) {
  if (!value || value.length > 100) return undefined;
  const delay = /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.min(86_400_000, Math.max(0, Math.ceil(delay))) : undefined;
}

export function deepSeekModel(selected: string) {
  const parsed = modelSchema.safeParse(selected);
  if (!parsed.success) throw new AnalysisError('当前阅读器仅支持 DeepSeek Flash。', 400);
  return parsed.data;
}

export function completionBody(body: CompletionRequest) {
  return {
    model: body.model,
    messages: [
      {role: 'system', content: body.system},
      {role: 'user', content: body.images.length ? [
        {type: 'text', text: body.prompt},
        ...body.images.flatMap(image => [
          {type: 'text', text: image.context},
          {type: 'image_url', image_url: {url: image.dataUrl}},
        ]),
      ] : body.prompt},
    ],
    thinking: {type: body.thinking ? 'enabled' : 'disabled'},
    response_format: {type: 'json_object'},
    stream: body.stream,
    ...(body.stream ? {stream_options: {include_usage: true}} : {}),
  };
}

export async function deepSeekJSON(config: DeepSeekConfig, system: string, data: unknown, signal?: AbortSignal, fetcher?: typeof fetch, images: CompletionImage[] = []) {
  if (signal?.aborted) throw new AnalysisError('本次分析已取消。', 504);
  const model = config.request && config.service && config.service !== 'deepseek'
    ? z.string().regex(/^[A-Za-z0-9._:/+@-]{1,120}$/).parse(config.model) : deepSeekModel(config.model);
  config.beforeRequest?.();
  config.onTiming?.('provider_calls', 1);
  const body: CompletionRequest = {
    ...(config.task ? {task: config.task} : {}),
    model, system, prompt: JSON.stringify(data), images,
    thinking: Boolean(config.thinking), stream: Boolean(config.onPrimary),
  };
  const time = performance.now();
  try {
    // A test may inject its own transport. The app always supplies native IPC.
    const response = config.request ? await config.request(body, signal)
      : fetcher ? await fetcher(DEEPSEEK_ENDPOINT, {method: 'POST', signal, body: JSON.stringify(completionBody(body))})
      : (() => { throw new MissingAIKeyError(); })();
    config.onTiming?.('provider_headers_ms', performance.now() - time);
    if (!response.ok) {
      // Header status and Retry-After are still valid if the error body was interrupted.
      await response.body?.cancel().catch(() => {});
      const messages: Record<number, string> = {
        401: 'DeepSeek API Key 无效，请检查配置。',
        402: 'DeepSeek 账户余额不足，请在供应商平台检查额度。',
        403: 'DeepSeek 拒绝了本次请求，请检查供应商账户权限。',
        429: 'DeepSeek 请求过于频繁，请稍后重试。',
      };
      const status = response.status;
      const message = messages[status] ?? (status >= 500
        ? 'DeepSeek 暂时繁忙，请稍后重试。'
        : 'DeepSeek 未接受本次请求，请检查模型及输入能力。');
      if (status === 401 || status === 402 || status === 403 || status === 429) {
        throw new DeepSeekHTTPError(message, status, status === 429 ? retryAfter(response.headers.get('retry-after')) : undefined);
      }
      throw new AnalysisError(message, 502);
    }
    let content: string;
    if (response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
      content = await readDeepSeekStream(response, primary => {
        config.onTiming?.('provider_primary_ms', performance.now() - time);
        config.onPrimary?.(primary);
      });
    } else {
      const raw = await response.text();
      if (raw.length > 2_000_000) throw new AnalysisError('AI 服务返回内容过长，请重试。', 502);
      const envelope: unknown = JSON.parse(raw);
      if (envelope && typeof envelope === 'object' && 'usage' in envelope && envelope.usage && typeof envelope.usage === 'object') {
        config.onUsage?.(envelope.usage as Record<string, unknown>);
      }
      const parsed = completionSchema.safeParse(envelope);
      if (!parsed.success) throw new AnalysisError('AI 服务的响应格式无法读取，请重试。', 502);
      const choice = parsed.data.choices[0];
      if (choice.finish_reason === 'length') throw new DeepSeekOutputError('length', choice.message.content || undefined);
      if (choice.finish_reason !== 'stop' || !choice.message.content?.trim()) throw new AnalysisError('AI 服务未完成本次解析，请重试。', 502);
      content = choice.message.content;
      const primary = config.onPrimary && completedPrimary(content);
      if (primary) config.onPrimary?.(primary);
    }
    config.onTiming?.('provider_body_ms', performance.now() - time);
    try {
      return parseCompletionJSON(content);
    } catch {
      throw new DeepSeekOutputError('json', content);
    }
  } catch (error) {
    if (error instanceof AnalysisError) throw error;
    if (signal?.aborted) throw new AnalysisError('本次分析已取消。', 504);
    if (error instanceof SyntaxError) throw new AnalysisError('AI 服务的响应格式无法读取，请重试。', 502);
    throw new AnalysisError('暂时无法连接 DeepSeek，请检查网络后重试。', 502);
  }
}

export async function testDeepSeekConnection(config: DeepSeekConfig, signal?: AbortSignal, fetcher?: typeof fetch) {
  const value = await deepSeekJSON({...config, thinking: false}, 'Return only JSON, exactly {"ok":true}. This is a connection check.', {test: 'connection'}, signal, fetcher);
  if (!z.object({ok: z.literal(true)}).safeParse(value).success) throw new AnalysisError('AI 已响应，但测试结果无效。', 502);
  return {connected: true, model: config.model, message: '连接验证成功。'};
}
