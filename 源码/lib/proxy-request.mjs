// Only the configured gateway may restore a visitor IP for account rate limits.
// Public callers cannot choose their own rate-limit identity with a header.
function sameSecret(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

export function restoreProxyRequest(request, config) {
  const headers = new Headers(request.headers);
  const key = headers.get('x-transight-proxy-key');
  const origin = headers.get('x-transight-proxy-origin');
  const ip = headers.get('x-transight-client-ip');
  for (const name of ['x-transight-proxy-key', 'x-transight-proxy-origin', 'x-transight-client-ip']) headers.delete(name);
  if (config.secret?.length >= 32 && sameSecret(key, config.secret) && origin === config.origin && ip && ip.length <= 45 && /^[0-9a-f:.]+$/i.test(ip)) {
    headers.set('cf-connecting-ip', ip);
  }
  return new Request(request, {headers});
}
