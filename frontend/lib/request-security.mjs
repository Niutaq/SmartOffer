export function appOrigin(env) {
  const origin = env.SMARTOFFER_PUBLIC_ORIGIN;
  if (env.SMARTOFFER_ALLOW_LOCAL_HTTP === '1' && origin === 'http://127.0.0.1:3100') {
    return { origin, local: true };
  }
  try {
    const url = new URL(origin);
    if (url.protocol === 'https:' && url.origin === origin) return { origin, local: false };
  } catch {
    // Missing or malformed origin leaves the endpoint disabled.
  }
  return null;
}

export function responseJson(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

export async function readJsonBody(request, maximumBytes) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return { status: 415 };
  }
  if (Number(request.headers.get('content-length')) > maximumBytes) return { status: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 };
  try {
    const bytes = new Uint8Array(maximumBytes);
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > maximumBytes) {
        await reader.cancel();
        return { status: 413 };
      }
      bytes.set(value, length);
      length += value.length;
    }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    if (!value || Array.isArray(value) || typeof value !== 'object') return { status: 400 };
    return { value };
  } catch {
    return { status: 400 };
  }
}

export function rateLimited(message = 'Too many attempts. Try again later.', seconds = 60) {
  return responseJson({ error: message }, 429, { 'retry-after': String(seconds) });
}
