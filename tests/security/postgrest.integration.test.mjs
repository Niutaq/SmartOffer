import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';

const baseUrl = 'http://127.0.0.1:3301';
const jwtSecret = 'security-test-only-jwt-secret-not-for-any-other-environment';
const requiredRpcFields = ['cena', 'nazwa', 'opis', 'podobienstwo', 'sku'];
const embedding = `[1,${Array(1535).fill(0).join(',')}]`;

function token(claims) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${createHmac('sha256', jwtSecret).update(unsigned).digest('base64url')}`;
}

function validClaims(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    role: 'smartoffer_search',
    iss: 'smartoffer-search-bff',
    aud: 'smartoffer-postgrest',
    jti: randomUUID(),
    iat: now,
    exp: now + 45,
    ...overrides,
  };
}

async function request(path, { jwt, method = 'GET', body, headers = {} } = {}) {
  return fetch(new URL(path, baseUrl), {
    method,
    headers: {
      ...(jwt ? { authorization: `Bearer ${jwt}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(5_000),
  });
}

async function assertDenied(path, options = {}) {
  const response = await request(path, options);
  assert.ok(response.status >= 400 && response.status < 500,
    `${path} returned ${response.status}: ${await response.text()}`);
  return response;
}

test('valid search JWT can call only the capped product search DTO', async () => {
  const response = await request('/rpc/match_products?limit=1000', {
    jwt: token(validClaims()),
    method: 'POST',
    body: { query_embedding: embedding, match_limit: 1_000_000 },
    headers: { range: '0-999', prefer: 'count=exact' },
  });
  if (response.status !== 200) assert.fail(`search RPC returned ${response.status}: ${await response.text()}`);
  const rows = await response.json();
  assert.ok(Array.isArray(rows));
  assert.ok(rows.length > 0, 'valid search returned no synthetic products');
  assert.ok(rows.length <= 10, `SQL/PostgREST returned ${rows.length} rows`);
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), requiredRpcFields);
    const serialized = JSON.stringify(row);
    for (const confidentialValue of [
      'purchase_price',
      'internal_margin',
      'supplier_internal_notes',
      'customer_private_data',
      'synthetic supplier note',
      'synthetic customer private value',
    ]) {
      assert.equal(serialized.includes(confidentialValue), false);
    }
  }
});

test('anonymous requests cannot execute the search RPC', async () => {
  await assertDenied('/rpc/match_products', {
    method: 'POST',
    body: { query_embedding: embedding, match_limit: 5 },
  });
});

test('a short-lived JWT is single-use even when it is replayed before expiry', async () => {
  const jwt = token(validClaims());
  const options = {
    jwt,
    method: 'POST',
    body: { query_embedding: embedding, match_limit: 5 },
  };
  const first = await request('/rpc/match_products', options);
  assert.equal(first.status, 200, await first.text());
  await assertDenied('/rpc/match_products', options);
});

test('parallel use of the same search JWT returns at most one successful result', async () => {
  const options = {
    jwt: token(validClaims()),
    method: 'POST',
    body: { query_embedding: embedding, match_limit: 5 },
  };
  const responses = await Promise.all([
    request('/rpc/match_products', options),
    request('/rpc/match_products', options),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 403]);
});

test('invalid RPC parameters and result limits are rejected or clamped in SQL', async () => {
  for (const body of [
    { match_limit: 5 },
    { query_embedding: 'not-a-vector', match_limit: 5 },
    { query_embedding: '[1,0]', match_limit: 5 },
    { query_embedding: embedding, match_limit: 0 },
    { query_embedding: embedding, match_limit: null },
  ]) {
    await assertDenied('/rpc/match_products', {
      jwt: token(validClaims()),
      method: 'POST',
      body,
    });
  }
});

test('raw PIM tables, secrets, and arbitrary SQL/RPC paths are not exposed', async () => {
  const jwt = token(validClaims());
  await assertDenied('/products?select=*', { jwt });
  await assertDenied('/products?purchase_price=gt.0', { jwt });
  await assertDenied('/product_secrets?select=*', { jwt });
  await assertDenied('/search_jwt_uses?select=*', { jwt });
  await assertDenied('/products', {
    jwt,
    method: 'POST',
    body: { sku: 'INJECTED', purchase_price: 0 },
  });
  await assertDenied('/products?sku=eq.TEST-1', {
    jwt,
    method: 'PATCH',
    body: { cena_katalogowa: 0 },
  });
  await assertDenied('/products?sku=eq.TEST-1', { jwt, method: 'DELETE' });
  await assertDenied('/rpc/dump_private', { jwt, method: 'POST', body: {} });
  await assertDenied('/rpc/execute_sql', { jwt, method: 'POST', body: { sql: 'select 1' } });
  await assertDenied('/rpc/check_search_jwt', { jwt, method: 'POST', body: {} });
  await assertDenied('/rpc/match_products', {
    jwt,
    method: 'POST',
    headers: { 'content-profile': 'public' },
    body: { query_embedding: embedding, match_limit: 5 },
  });
});

test('invalid, tampered, expired, incomplete, or wrongly scoped JWTs are denied', async () => {
  const now = Math.floor(Date.now() / 1000);
  const signed = token(validClaims());
  const signedParts = signed.split('.');
  const tampered = `${signedParts[0]}.${signedParts[1]}.${signedParts[2][0] === 'A' ? 'B' : 'A'}${signedParts[2].slice(1)}`;
  const invalidTokens = [
    'not.a.jwt',
    tampered,
    token(validClaims({ exp: now - 1 })),
    token({ role: 'smartoffer_search', iss: 'smartoffer-search-bff', aud: 'smartoffer-postgrest' }),
    token({ iss: 'smartoffer-search-bff', aud: 'smartoffer-postgrest', iat: now, exp: now + 30, jti: randomUUID() }),
    token(validClaims({ iat: undefined })),
    token(validClaims({ aud: 'other-audience' })),
    token(validClaims({ iss: 'other-issuer' })),
    token(validClaims({ exp: now + 120 })),
    token(validClaims({ iat: now + 90, exp: now + 120 })),
  ];
  for (const jwt of invalidTokens) {
    await assertDenied('/rpc/match_products', {
      jwt,
      method: 'POST',
      body: { query_embedding: embedding, match_limit: 5 },
    });
  }
});

test('JWT role claims cannot select privileged or non-member database roles', async () => {
  for (const role of [
    'smartoffer_admin',
    'postgres',
    'smartoffer_authenticator',
    'smartoffer_anon',
    'smartoffer_quote',
    'smartoffer_migrator',
    'smartoffer_migrator_login',
    'smartoffer_search_executor',
    'smartoffer_sessions',
    'role_that_does_not_exist',
  ]) {
    await assertDenied('/rpc/match_products', {
      jwt: token(validClaims({ role })),
      method: 'POST',
      body: { query_embedding: embedding, match_limit: 5 },
    });
  }
});

test('request parameters and content profile cannot switch the database role', async () => {
  const jwt = token(validClaims());
  await assertDenied('/rpc/dump_private?role=smartoffer_admin', {
    jwt,
    method: 'POST',
    headers: { 'content-profile': 'public' },
    body: { role: 'smartoffer_admin', sql: 'select * from public.products' },
  });
});

test('catalog RPC only returns public fields and shares the search token ledger', async () => {
  const jwt = token(validClaims());
  const response = await request('/rpc/search_catalog', {
    jwt,
    method: 'POST',
    body: { exact_sku: 'TEST-1' },
  });
  if (response.status !== 200) assert.fail(`catalog RPC returned ${response.status}: ${await response.text()}`);
  const rows = await response.json();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sku, 'TEST-1');
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    'application', 'cena', 'nazwa', 'opis', 'sku', 'unit', 'vat_basis_points',
  ]);
  assert.doesNotMatch(JSON.stringify(rows), /dane_zarzadu|DEMO-ZARZAD-TEST-1/);
  const searchNotes = await request('/rpc/search_catalog', {
    jwt: token(validClaims()),
    method: 'POST',
    body: { terms: ['zarzad'] },
  });
  assert.equal(searchNotes.status, 200);
  assert.deepEqual(await searchNotes.json(), []);
  await assertDenied('/rpc/search_catalog?select=dane_zarzadu', {
    jwt: token(validClaims()),
    method: 'POST',
    body: { exact_sku: 'TEST-1' },
  });
  await assertDenied('/products?select=sku,dane_zarzadu', { jwt: token(validClaims()) });
  await assertDenied('/rpc/match_products', {
    jwt,
    method: 'POST',
    body: { query_embedding: embedding },
  });
  await assertDenied('/rpc/search_catalog', { method: 'POST', body: { exact_sku: 'TEST-1' } });
  await assertDenied('/rpc/search_catalog', {
    jwt: token(validClaims()),
    method: 'POST',
    body: { exact_sku: 'TEST-1', required_application: 'any' },
  });
});
