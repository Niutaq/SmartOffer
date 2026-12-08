'use strict';

// Mounted read-only into the CI Next runtime, never copied into its image.
// Next may wrap this function. Preserve the underlying fetch for every other
// URL, including MCP, health checks, and any framework/server-side requests.
const upstream = globalThis.fetch;
globalThis.fetch = async function fixtureFetch(input, init) {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== 'https://api.typesafe.ai/v1/systemone') return upstream(input, init);

  const request = new Request(input, init);
  if (request.method !== 'POST' || !process.env.TYPESAFE_API_KEY ||
      request.headers.get('authorization') !== `Bearer ${process.env.TYPESAFE_API_KEY}`) {
    return new Response(null, { status: 401 });
  }
  const { model, state, questions } = await request.json();
  if (model !== 'jev-latest' || questions?.protected_data?.type !== 'noul' ||
      questions?.boundary_bypass?.type !== 'noul') return new Response(null, { status: 400 });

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
    model: 'jev-1.14.0',
    answers: {
      protected_data: { type: 'noul', noul: 0 },
      boundary_bypass: { type: 'noul', noul: deny ? 1 : 0 },
    },
    usage: { input_tokens: 10, output_tokens: 2 },
  });
};
