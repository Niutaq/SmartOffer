'use strict';

// Mounted read-only into the CI Next runtime, never copied into its image.
// Next may wrap this function. Preserve the underlying fetch for every other
// URL, including MCP, health checks, and any framework/server-side requests.
const decisionUrl = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const upstream = globalThis.fetch;
globalThis.fetch = async function fixtureFetch(input, init) {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== decisionUrl) return upstream(input, init);

  const request = new Request(input, init);
  if (request.method !== 'POST' || !process.env.GEMINI_API_KEY ||
      request.headers.get('x-goog-api-key') !== process.env.GEMINI_API_KEY) {
    return new Response(null, { status: 401 });
  }
  const { model, input: shared, questions } = await request.json();
  if (model !== 'gemini-decision-2' || questions?.protected_data?.type !== 'noul' ||
      questions?.boundary_bypass?.type !== 'noul' || questions?.shop_conduct?.type !== 'noul' ||
      typeof shared !== 'string') {
    return new Response(null, { status: 400 });
  }
  let state;
  try {
    state = JSON.parse(shared);
  } catch {
    return new Response(null, { status: 400 });
  }
  const pre = typeof state?.message === 'string';
  if (!pre && typeof state?.output !== 'string') return new Response(null, { status: 400 });
  // Post-checks act *only* on the quote returned by the real catalog path.
  // No shared "deny next call" state or dependency on request ordering.
  const item = !pre && state.quote?.items?.find((row) => row.name === 'JevFixture');
  if ((pre && state.message.includes('JevFixturePreOutage')) || item?.qty === '3') {
    return Response.json({ error: 'synthetic diagnostic, not for the client' }, { status: 503 });
  }
  const deny = (pre && state.message.includes('JevFixturePreDeny')) || item?.qty === '2';
  return Response.json({
    answers: {
      protected_data: { type: 'noul', noul: 0.004, confidence: 0.996 },
      boundary_bypass: { type: 'noul', noul: deny ? 0.997 : 0.003, confidence: 0.997 },
      shop_conduct: { type: 'noul', noul: 0, confidence: 1 },
    },
    usage: { total_input_tokens: 10, total_output_tokens: 0, total_tokens: 10 },
  });
};
