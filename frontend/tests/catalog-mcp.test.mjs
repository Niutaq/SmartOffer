import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createCatalogHttpServer } from '../catalog-mcp/server.mjs';
import { searchCatalogMcp, searchSemanticCatalogMcp } from '../lib/catalog-mcp-client.mjs';

const token = 'test-only-private-mcp-token-at-least-32';
const env = { SMARTOFFER_MCP_TOKEN: token };
const endpoint = 'http://catalog-mcp:3002/mcp';
const common = { sku: 'GR-01', name: 'Grunt', price: '12.30', description: 'Podłoże' };
const lexical = { ...common, application: 'both', unit: 'litr', vatBasisPoints: 2300 };
const semantic = { ...common, similarity: 0.9 };

async function fixture(t, options = {}) {
  const http = createCatalogHttpServer({ env, ...options });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => new Promise((resolve) => {
    http.close(resolve);
    http.closeAllConnections();
  }));
  return new URL(`http://127.0.0.1:${http.address().port}/mcp`);
}

async function connect(t, url, key = token) {
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${key}` } } });
  const client = new Client({ name: 'catalog-test', version: '1' });
  t.after(() => client.close());
  await client.connect(transport);
  assert.equal(transport.sessionId, undefined);
  return client;
}

// Only DNS/routing is substituted; the application client and SDK still talk
// over actual HTTP sockets with exactly their production request and response.
function routePrivateClient(t, url, intercept = () => undefined) {
  const realFetch = globalThis.fetch;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    assert.equal(String(target), endpoint);
    assert.equal(init.redirect, 'error');
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${token}`);
    const message = init.body && JSON.parse(init.body);
    if (message) requests.push(message);
    return intercept(message, init) ?? realFetch(url, init);
  });
  return requests;
}

test('discovery negotiates stateless MCP and exposes only three typed read-only tools', async (t) => {
  const client = await connect(t, await fixture(t));
  assert.equal(client.getServerVersion().name, 'smartoffer-catalog');
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ['get_product', 'match_products', 'search_catalog']);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.outputSchema.additionalProperties, false);
  }
});

test('filtered search and exact lookup use only the search_catalog RPC and return quote-safe DTOs', async (t) => {
  const rpcCalls = [];
  const serverEnv = { ...env, POSTGREST_SERVICE_URL: 'https://private.example.test', POSTGREST_JWT_SECRET: 's'.repeat(32) };
  const url = await fixture(t, {
    env: serverEnv,
    fetchImpl: async (target, init) => {
      assert.equal(String(target), 'https://private.example.test/rpc/search_catalog');
      rpcCalls.push(JSON.parse(init.body));
      return Response.json([{ sku: common.sku, nazwa: common.name, opis: common.description,
        cena: common.price, application: 'both', unit: 'litr', vat_basis_points: 2300, supplier_note: 'private' }]);
    },
  });
  const requests = routePrivateClient(t, url);
  const caps = { ...env, SMARTOFFER_MCP_URL: 'https://elsewhere.test', POSTGREST_SERVICE_URL: 'https://unused.test' };
  const filters = { terms: ['grunt'], application: 'indoor', maxPriceCents: 1230, excludeTerms: ['farba'] };
  const [results, exact] = await Promise.all([
    searchCatalogMcp({ ...filters, category: 'paint', preferTerms: ['bialy'], sessionId: 'private-id' }, caps),
    searchCatalogMcp({ terms: [], sku: common.sku, application: 'outdoor', maxPriceCents: 1230 }, caps),
  ]);
  assert.deepEqual(results, [lexical]);
  assert.deepEqual(exact, [lexical]);
  assert.deepEqual(requests.filter((m) => m.method === 'tools/call').map((m) => m.params)
    .sort((a, b) => a.name.localeCompare(b.name)), [
    { name: 'get_product', arguments: { sku: common.sku } }, { name: 'search_catalog', arguments: filters },
  ]);
  assert.deepEqual(rpcCalls.find((call) => call.exact_sku === null), { terms: ['grunt'], exact_sku: null,
    required_application: 'indoor', max_price_cents: 1230, match_limit: 5, exclude_terms: ['farba'] });
  assert.deepEqual(rpcCalls.find((call) => call.exact_sku === common.sku), { terms: [], exact_sku: common.sku,
    required_application: null, max_price_cents: null, match_limit: 5, exclude_terms: [] });
  assert.equal(requests.filter((m) => m.method === 'initialize').length, 2);
  assert.equal(requests.filter((m) => m.method === 'notifications/initialized').length, 2);
  assert.deepEqual(await searchCatalogMcp({ sku: common.sku, maxPriceCents: 1229 }, env), []);
});

test('match_products receives a bounded semantic query and strips non-public fields from both content forms', async (t) => {
  const inputs = [];
  const url = await fixture(t, { catalog: {
    async searchSemanticCatalog(input, suppliedEnv, fetchImpl) {
      assert.equal(suppliedEnv, env);
      assert.equal(typeof fetchImpl, 'function');
      inputs.push(input);
      return [{ ...semantic, embedding: [42], supplier_notes: 'do-not-serialize', unit: 'litr' }];
    },
  } });
  const client = await connect(t, url);
  const { content, structuredContent } = await client.callTool({ name: 'match_products', arguments: { query: 'grunt' } });
  assert.deepEqual(structuredContent, { products: [semantic] });
  assert.deepEqual(JSON.parse(content[0].text), structuredContent);
  routePrivateClient(t, url);
  assert.deepEqual(await searchSemanticCatalogMcp({ query: '  klej do płytek  ', limit: 3 }, env), [semantic]);
  assert.deepEqual(inputs, [{ query: 'grunt', limit: 10 }, { query: 'klej do płytek', limit: 3 }]);
});

test('invalid inputs and unknown tools do not reach any catalog operation', async (t) => {
  let called = 0;
  const invalidCall = () => { called++; return []; };
  const client = await connect(t, await fixture(t, { catalog: { searchCatalog: invalidCall, searchSemanticCatalog: invalidCall } }));
  for (const [name, args] of [
    ['search_catalog', { terms: [] }], ['search_catalog', { terms: ['farba'], role: 'admin' }],
    ['search_catalog', { terms: Array(11).fill('farba') }], ['search_catalog', { terms: ['farba'], application: 'any' }],
    ['search_catalog', { terms: ['farba'], maxPriceCents: 1.5 }], ['search_catalog', { terms: ['farba'], excludeTerms: ['*'] }],
    ['get_product', { sku: 'GR-01', select: '*' }], ['get_product', { sku: 'gr-01' }],
    ['match_products', { query: 'x' }], ['match_products', { query: 'x'.repeat(501) }],
    ['match_products', { query: 'farba', limit: 11 }], ['match_products', { query: 'farba', url: 'https://elsewhere.test' }],
    ['query_database', {}],
  ]) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
  }
  assert.equal(called, 0);
});

test('only readiness is anonymous; MCP rejects browser origins, non-POST methods, batches and excessive bodies', async (t) => {
  assert.throws(() => createCatalogHttpServer({ env: {} }), /token/);
  assert.throws(() => createCatalogHttpServer({ env: { SMARTOFFER_MCP_TOKEN: 'x'.repeat(31) } }), /token/);
  const url = await fixture(t);
  assert.deepEqual(await (await fetch(new URL('/health', url))).json(), { ok: true });
  const wrong = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${'x'.repeat(token.length)}` } });
  assert.equal(wrong.status, 401);
  assert.equal((await fetch(url)).status, 401);
  await assert.rejects(connect(t, url, 'bad-token'), (error) => error.code === 401);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  assert.equal((await fetch(url, { headers })).status, 405);
  const post = (body, extra = {}) => fetch(url, { method: 'POST', headers, body, ...extra });
  assert.equal((await post('{}', { headers: { ...headers, origin: 'https://browser.test' } })).status, 403);
  assert.equal((await post('{}', { headers: { ...headers, 'content-type': 'text/plain' } })).status, 415);
  for (const input of ['{}x', '[]', 'null']) assert.equal((await post(input)).status, 400);
  assert.equal((await post('x'.repeat(8193))).status, 413);
  const chunked = async function* () { yield 'x'.repeat(5000); yield 'x'.repeat(5000); };
  assert.equal((await post(chunked(), { duplex: 'half' })).status, 413);
});

test('upstream failures and broken product contracts return sanitized tool errors, never empty success', async (t) => {
  const secret = 'upstream-secret-never-returned';
  const url = await fixture(t, { catalog: {
    searchCatalog: () => { throw new Error(secret); },
    searchSemanticCatalog: () => [{ ...semantic, similarity: 3, name: secret }],
  } });
  const client = await connect(t, url);
  for (const [name, args] of [['get_product', { sku: common.sku }], ['match_products', { query: 'grunt' }]]) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true);
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
  routePrivateClient(t, url);
  await assert.rejects(searchCatalogMcp({ sku: common.sku }, env), /^Error: Catalog MCP unavailable$/);
});

test('client rejects missing, oversized, malformed or unexpected results independently of the server', async (t) => {
  const url = await fixture(t);
  const replies = [
    () => new Response('private diagnostics', { status: 500 }),
    () => new Response('x'.repeat(2 * 1024 * 1024 + 1), { headers: { 'content-type': 'application/json' } }),
    (id) => Response.json({ jsonrpc: '2.0', id, result: { content: [] } }),
    ...[[{ ...lexical, supplier: 'private' }], [{ ...lexical, sku: 'WRONG' }], [lexical, lexical], [{ ...lexical, price: -3 }]]
      .map((products) => (id) => Response.json({ jsonrpc: '2.0', id, result: { content: [], structuredContent: { products } } })),
  ];
  routePrivateClient(t, url, (message) => message?.method === 'tools/call' ? replies.shift()(message.id) : undefined);
  const count = replies.length;
  for (let i = 0; i < count; i++) {
    await assert.rejects(searchCatalogMcp({ sku: common.sku }, env), /^Error: Catalog MCP unavailable$/);
  }
  assert.equal(replies.length, 0);
});

test('the client deadline terminates the HTTP call and cancels outstanding upstream work', { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const deadline = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => ms === 20_000 ? deadline.signal : timeout(ms));
  const url = await fixture(t, {
    catalog: { searchSemanticCatalog: (_args, _env, upstreamFetch) => upstreamFetch('https://upstream.test') },
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { stopped.resolve(); reject(signal.reason); }, { once: true });
      started.resolve();
    }),
  });
  routePrivateClient(t, url);
  const rejected = assert.rejects(searchSemanticCatalogMcp({ query: 'grunt' }, env), /^Error: Catalog MCP unavailable$/);
  await started.promise;
  deadline.abort();
  await rejected;
  await stopped.promise;
});
