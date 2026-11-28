// Only the explicitly started loopback preview exposes this transport. Release
// builds and ordinary web pages cannot discover or start a local agent.
export function supportsPreviewAgent(kind = 'codex') {
  return import.meta.env.DEV && import.meta.env.READER_AGENT_PREVIEW === true
    && typeof location !== 'undefined' && location.hostname === '127.0.0.1'
    && location.protocol === 'http:' && ['codex','kimi'].includes(kind);
}

export const supportsPreviewProvider = () => supportsPreviewAgent();

let session: Promise<string> | undefined;
async function sessionToken() {
  if (!session) session = (async () => {
    const response = await fetch('/__reader_agent/session', {
      headers: {'X-Reader-Preview': '1'}, cache: 'no-store', credentials: 'same-origin',
    });
    if (!response.ok) throw 'preview-agent-unavailable';
    const value = await response.json();
    if (typeof value.token !== 'string' || !value.kinds?.includes('codex')) throw 'preview-agent-unavailable';
    return value.token as string;
  })().catch(error => {session = undefined; throw error;});
  return session;
}

export async function previewAgentRpc<T, E = never>(method: string, params: Record<string, unknown>, receive?: (event: E) => void, signal?: AbortSignal): Promise<T> {
  if (!supportsPreviewAgent()) throw 'preview-agent-unavailable';
  signal?.throwIfAborted();
  const id = crypto.randomUUID();
  const token = await sessionToken();
  signal?.throwIfAborted();
  let response: Response;
  try {
    response = await fetch('/__reader_agent/rpc', {
      signal, method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: {'Content-Type': 'application/json', 'X-Reader-Preview': '1', 'X-Reader-Token': token},
      body: JSON.stringify({id, method, params}),
    });
  } catch (error) { if(signal?.aborted) throw new DOMException('Aborted','AbortError'); throw 'preview-agent-unavailable'; }
  // Never automatically retry generation or login after a lost connection.
  if (!response.ok || !response.body) {session = undefined; throw 'preview-agent-unavailable';}
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      buffer += decoder.decode(value, {stream: !done});
      if (buffer.length > 12_000_000) throw 'response-too-large';
      let boundary: number;
      while ((boundary = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, boundary).trim();
        buffer = buffer.slice(boundary + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        if (message.id !== id) throw 'interrupted';
        if ('event' in message) receive?.(message.event as E);
        else if ('error' in message) throw typeof message.error === 'string' ? message.error : 'agent-failed';
        else if ('result' in message) return message.result as T;
      }
      if (done) throw 'interrupted';
    }
  } finally {await reader.cancel().catch(() => {}); reader.releaseLock();}
}
