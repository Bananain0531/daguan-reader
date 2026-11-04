const STREAM_TYPE = 'application/vnd.transight.stream+json';
const PRIVATE_HEADERS = {'Cache-Control': 'private, no-store', 'Netlify-CDN-Cache-Control': 'no-store'};

export function createReaderGateway(settings, fetcher = fetch, heartbeatMs = 5000) {
  const backend = new URL(settings.backendOrigin);
  const frontend = new URL(settings.frontendOrigin);
  if (backend.protocol !== 'https:' || frontend.protocol !== 'https:' || settings.proxySecret?.length < 32 || !settings.proxySecret) throw new Error('Gateway is not configured.');
  return async function gateway(request, context) {
    const url = new URL(request.url);
    if (url.origin !== frontend.origin || !url.pathname.startsWith('/api/')) return Response.json({error: '请从 Transight 正式地址打开阅读器。'}, {status: 403, headers: PRIVATE_HEADERS});
    const origin = request.headers.get('origin');
    if ((origin && origin !== frontend.origin) || request.headers.get('sec-fetch-site') === 'cross-site') return Response.json({error: '请求来源无效，请从阅读器页面重试。'}, {status: 403, headers: PRIVATE_HEADERS});
    const target = new URL(url.pathname + url.search, backend);
    const headers = new Headers(request.headers);
    const skinPurchase = request.method === 'POST' && /^\/api\/skins\/(jiangnan-mist|qinglv-mountains)\/purchase$/.test(url.pathname);
    if (skinPurchase && origin === frontend.origin) headers.set('origin', backend.origin);
    const nativeNearby = request.method === 'POST' && url.pathname === '/api/analysis' && headers.get('x-transight-nearby-stream') === '1';
    const nativeQuestion = request.method === 'POST' && url.pathname === '/api/analysis' && headers.get('x-transight-question-stream') === '1';
    const nativeChinese = request.method === 'POST' && url.pathname === '/api/chinese-analysis' && headers.get('x-transight-chinese-stream') === '1';
    const nativeAssist = request.method === 'POST' && url.pathname === '/api/assist/v2' && headers.get('x-transight-assist-stream') === '1';
    const nativeStream = nativeNearby || nativeQuestion || nativeChinese || nativeAssist;
    // Word, sentence and conversation queries relay native NDJSON frames so text is
    // visible before the final modules arrive. Legacy clients retain JSON.
    if (!nativeNearby) headers.delete('x-transight-nearby-stream');
    if (!nativeQuestion) headers.delete('x-transight-question-stream');
    if (!nativeChinese) headers.delete('x-transight-chinese-stream');
    if (!nativeAssist) headers.delete('x-transight-assist-stream');
    for (const name of ['host', 'connection', 'content-length', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for', 'x-transight-proxy-key', 'x-transight-proxy-origin', 'x-transight-client-ip']) headers.delete(name);
    // Browser-offered encodings (including zstd) need not be decodable by the
    // edge runtime. Request uncompressed JSON before relaying its bytes.
    headers.set('accept-encoding', 'identity');
    headers.set('x-transight-proxy-key', settings.proxySecret);
    headers.set('x-transight-proxy-origin', frontend.origin);
    if (context.ip) headers.set('x-transight-client-ip', context.ip);
    const abort = new AbortController();
    const cancel = () => abort.abort();
    request.signal.addEventListener('abort', cancel, {once: true});
    if (request.signal.aborted) abort.abort();
    const upstream = new Request(target, {method: request.method, headers,
      ...(request.method === 'GET' || request.method === 'HEAD' ? {} : {body: request.body, duplex: 'half'}), signal: abort.signal, redirect: 'manual'});
    const slow = (request.method === 'POST' && ['/api/assist/v2','/api/assist/v2/connection','/api/analysis', '/api/chinese-analysis', '/api/analysis/connection', '/api/analysis/provider', '/api/analysis/dictionary', '/api/research', '/api/research/vision', '/api/research/document-vision', '/api/research/translation'].includes(url.pathname)) ||
      (request.method === 'POST' && url.pathname==='/api/library' && request.headers.has('x-transight-import-id')) ||
      (request.method === 'GET' && /^\/api\/library\/[^/]+$/.test(url.pathname) && url.searchParams.get('view') !== 'entry' && request.headers.get('x-transight-library-stream')==='1') ||
      (request.method === 'PUT' && url.pathname === '/api/favorites') ||
      (request.method === 'POST' && /^\/api\/favorites\/[^/]+\/translate$/.test(url.pathname));
    if (!slow || nativeStream) {
      let transferred = false, nearbyDeadline;
      const finish = () => {clearTimeout(nearbyDeadline); request.signal.removeEventListener('abort', cancel);};
      try {
        if (nativeStream) nearbyDeadline = setTimeout(cancel, 210_000);
        const response = await fetcher(upstream);
        let body = response.body;
        if (nativeStream && body) {
          const reader = body.getReader();
          body = new ReadableStream({
            async pull(controller) {
              try {const part = await reader.read(); if (part.done) {finish(); controller.close();} else controller.enqueue(part.value);}
              catch {finish(); controller.error(new Error('Upstream response was interrupted'));}
            },
            async cancel() {cancel(); finish(); await reader.cancel().catch(() => {});},
          });
          transferred = true;
        }
        const output = new Response(body, response);
        for (const [name, value] of Object.entries(PRIVATE_HEADERS)) output.headers.set(name, value);
        const location = output.headers.get('location');
        if (location && new URL(location, backend).origin === backend.origin) {
          const destination = new URL(location, backend);
          output.headers.set('location', destination.pathname + destination.search + destination.hash);
        }
        return output;
      } catch {return Response.json({error: '阅读器暂时无法连接，请稍后重试。'}, {status: 502, headers: PRIVATE_HEADERS});}
      finally {if (!transferred) finish();}
    }
    const encoder = new TextEncoder();
    let timer, deadline, stopped = false;
    const finish = () => {clearInterval(timer); clearTimeout(deadline); request.signal.removeEventListener('abort', cancel);};
    const stream = new ReadableStream({
      start(controller) {
        // Send headers immediately and harmless JSON whitespace while AI runs.
        controller.enqueue(encoder.encode('\n'));
        timer = setInterval(() => {if (!stopped) controller.enqueue(encoder.encode('\n'));}, heartbeatMs);
        deadline = setTimeout(() => abort.abort(), 210_000);
        void (async () => {
          let startedBody=false;
          try {
            const response = await fetcher(upstream);
            if(!response.headers.get('content-type')?.toLowerCase().includes('json')){await response.body?.cancel();throw new Error('Upstream response was not JSON');}
            if(stopped){await response.body?.cancel();return;}
            // Relay JSON bytes instead of parsing/stringifying multi-megabyte
            // books inside the edge CPU budget. Whitespace heartbeats are only
            // valid before the payload, never inside a quoted JSON string.
            clearInterval(timer);startedBody=true;
            controller.enqueue(encoder.encode(`{"status":${response.status},"data":`));
            const reader=response.body?.getReader();
            if(reader){while(!stopped){const part=await reader.read();if(part.done)break;if(!stopped)controller.enqueue(part.value);}}
            else if(!stopped)controller.enqueue(encoder.encode('null'));
            if(!stopped){controller.enqueue(encoder.encode('}'));stopped=true;controller.close();}
          } catch {
            if(!stopped){stopped=true;if(startedBody)controller.error(new Error('Upstream response was interrupted'));
              else {controller.enqueue(encoder.encode(JSON.stringify({status:502,data:{error:'请求未完成，请稍后重试；已保存的收藏或分段笔记会保留。'}})));controller.close();}}
          } finally {finish();}
        })();
      },
      cancel() {stopped = true; abort.abort(); finish();},
    });
    return new Response(stream, {headers: {...PRIVATE_HEADERS, 'Content-Type': STREAM_TYPE, 'X-Content-Type-Options': 'nosniff'}});
  };
}
