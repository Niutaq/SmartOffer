import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { handleProductSearch as serveSearch, MAX_PRODUCT_RESULTS, searchSemanticCatalog } from '../lib/product-search.mjs';

// Exercise the real embedding/RPC adapter below the HTTP validation tests.
// The MCP transport itself is covered separately in catalog-mcp.test.mjs.
const handleProductSearch = (request, { fetchImpl, ...options }) => serveSearch(request, {
  ...options, search: (input, config) => searchSemanticCatalog(input, config, fetchImpl),
});

const dimensions = 1536;
const token = 'test-search-token-that-is-long-enough-for-the-test';
const jwtSecret = 'test-jwt-secret-that-is-long-enough-for-the-test';
const env = {
  SMARTOFFER_SEARCH_TOKEN: token,
  SMARTOFFER_EMBEDDING_DIMENSIONS: String(dimensions),
  POSTGREST_JWT_SECRET: jwtSecret,
  POSTGREST_SERVICE_URL: 'https://postgrest.internal.test',
  AI_GATEWAY_KEY: 'test-gateway-key',
};

function makeRequest(body, overrides = {}) {
  const { headers: overrideHeaders = {}, ...initOverrides } = overrides;
  return new Request('https://app.test/api/search/products', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...overrideHeaders,
    },
    body: JSON.stringify(body),
    ...initOverrides,
  });
}

function successfulFetch(calls, products = []) {
  return async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('/embeddings?')) {
      return Response.json({ data: [{ embedding: Array(dimensions).fill(0.125) }] });
    }
    return Response.json(products);
  };
}

test('rejects missing service authentication before any upstream call', async () => {
  let called = false;
  const response = await handleProductSearch(
    new Request('https://app.test/api/search/products', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'płyta' }),
    }),
    { env, fetchImpl: async () => (called = true, Response.json([])) },
  );
  assert.equal(response.status, 401);
  assert.equal(called, false);
});

test('rejects malformed, unknown, and non-JSON parameters', async () => {
  for (const body of [
    { query: 'x' },
    { query: 'farba', table: 'products' },
    { query: 'farba', sql: 'select * from products' },
    { query: ['farba'] },
    { query: 'farba', limit: -1 },
  ]) {
    const response = await handleProductSearch(makeRequest(body), { env, fetchImpl: async () => assert.fail() });
    assert.equal(response.status, 400);
  }
  const mediaResponse = await handleProductSearch(
    makeRequest({ query: 'farba' }, { headers: { 'content-type': 'text/plain' } }),
    { env, fetchImpl: async () => assert.fail() },
  );
  assert.equal(mediaResponse.status, 415);
  const invalidMediaType = await handleProductSearch(
    makeRequest({ query: 'farba' }, { headers: { 'content-type': 'application/jsonp' } }),
    { env, fetchImpl: async () => assert.fail() },
  );
  assert.equal(invalidMediaType.status, 415);
});

test('rejects request bodies over the configured byte limit', async () => {
  const response = await handleProductSearch(makeRequest({ query: 'x'.repeat(9_000) }), {
    env,
    fetchImpl: async () => assert.fail(),
  });
  assert.equal(response.status, 413);
});

test('clamps an excessive result count and only calls the fixed RPC path', async () => {
  const calls = [];
  const upstreamProducts = Array.from({ length: 15 }, (_, index) => ({
    sku: `SKU-${index}`,
    nazwa: `Produkt ${index}`,
    opis: 'Opis',
    cena: '12.50',
    podobienstwo: 0.7,
  }));
  const response = await handleProductSearch(makeRequest({ query: 'wełna', limit: 500 }), {
    env: { ...env, POSTGREST_JWT_ROLE: 'smartoffer_admin' },
    fetchImpl: successfulFetch(calls, upstreamProducts),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).products.length, MAX_PRODUCT_RESULTS);
  const rpc = calls.find((call) => call.url.includes('/rpc/'));
  assert.ok(rpc);
  assert.equal(new URL(rpc.url).pathname, '/rpc/match_products');
  assert.equal(JSON.parse(rpc.init.body).match_limit, MAX_PRODUCT_RESULTS);
  assert.equal(new URL(rpc.url).protocol, 'https:');
  assert.match(rpc.init.headers.authorization, /^Bearer [^.]+\.[^.]+\.[^.]+$/);
  const serviceJwt = rpc.init.headers.authorization.slice('Bearer '.length);
  const [header, payload, signature] = serviceJwt.split('.');
  const expectedSignature = createHmac('sha256', jwtSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  assert.equal(signature, expectedSignature);
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  assert.equal(claims.role, 'smartoffer_search');
  assert.equal(claims.iss, 'smartoffer-search-bff');
  assert.equal(claims.aud, 'smartoffer-postgrest');
  assert.match(claims.jti, /^[0-9a-f-]{36}$/u);
  assert.ok(claims.exp - claims.iat <= 60);
});

test('returns only allowlisted DTO fields from the database response', async () => {
  const calls = [];
  const response = await handleProductSearch(makeRequest({ query: 'płyta' }), {
    env,
    fetchImpl: successfulFetch(calls, [
      {
        sku: 'SKU-1',
        nazwa: 'Płyta testowa',
        opis: 'Opis',
        cena: '12.50',
        podobienstwo: 0.91,
        margin: 'secret',
        internal_note: 'secret',
      },
    ]),
  });
  assert.equal(response.status, 200);
  const { products } = await response.json();
  assert.deepEqual(Object.keys(products[0]).sort(), ['description', 'name', 'price', 'similarity', 'sku']);
  assert.equal(products[0].sku, 'SKU-1');
  assert.equal(products[0].price, '12.50');
});

test('does not expose upstream response bodies or internal error details', async () => {
  const response = await handleProductSearch(makeRequest({ query: 'klej' }), {
    env,
    fetchImpl: async () => new Response('secret upstream diagnostics', { status: 500 }),
    logger: { error() {} },
  });
  assert.equal(response.status, 502);
  const body = await response.text();
  assert.equal(body.includes('secret upstream diagnostics'), false);
  assert.equal(body.includes('test-gateway-key'), false);
});

test('rejects body-provided URL, SQL, table and column selection', async () => {
  const response = await handleProductSearch(
    makeRequest({ query: 'cement', url: 'https://attacker.test', path: '/products', column: '*' }),
    { env, fetchImpl: async () => assert.fail() },
  );
  assert.equal(response.status, 400);
});

test('uses authenticated approved search and preserves a successful product result', async () => {
  const calls = [];
  const response = await handleProductSearch(makeRequest({ query: 'grunt do ścian', limit: 5 }), {
    env,
    fetchImpl: successfulFetch(calls, [
      { sku: 'GR-1', nazwa: 'Grunt', opis: 'Podłoże', cena: 25, podobienstwo: 0.8 },
    ]),
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).products, [
    { sku: 'GR-1', name: 'Grunt', description: 'Podłoże', price: '25', similarity: 0.8 },
  ]);
  assert.equal(calls.length, 2);
});

test('requires configured HTTPS PostgREST URL and fails closed on upstream schema mismatch', async () => {
  const insecureEnv = { ...env, POSTGREST_SERVICE_URL: 'http://postgrest.internal.test' };
  const configResponse = await handleProductSearch(makeRequest({ query: 'farba' }), {
    env: insecureEnv,
    fetchImpl: async () => assert.fail(),
  });
  assert.equal(configResponse.status, 503);

  const mismatch = await handleProductSearch(makeRequest({ query: 'farba' }), {
    env,
    fetchImpl: async (url) =>
      String(url).includes('/embeddings?')
        ? Response.json({ data: [{ embedding: [0.2] }] })
        : Response.json([]),
    logger: { error() {} },
  });
  assert.equal(mismatch.status, 502);
});

test('rejects an oversized upstream response without returning its content', async () => {
  let calls = 0;
  const response = await handleProductSearch(makeRequest({ query: 'farba' }), {
    env,
    fetchImpl: async (url) => {
      calls += 1;
      if (String(url).includes('/embeddings?')) {
        return Response.json({ data: [{ embedding: Array(dimensions).fill(0.1) }] });
      }
      return new Response('x'.repeat(1_100_000), { status: 200 });
    },
    logger: { error() {} },
  });
  assert.equal(calls, 2);
  assert.equal(response.status, 502);
  assert.equal((await response.text()).includes('xxxx'), false);
});
