import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { searchSemanticCatalogMcp } from './catalog-mcp-client.mjs';

export const MAX_PRODUCT_RESULTS = 10;
const EMBEDDING_DIMENSIONS = 1536;
const POSTGREST_SEARCH_ROLE = 'smartoffer_search';
const POSTGREST_JWT_ISSUER = 'smartoffer-search-bff';
const POSTGREST_JWT_AUDIENCE = 'smartoffer-postgrest';
const MAX_BODY_BYTES = 8_192;
const MAX_EMBEDDING_RESPONSE_BYTES = 256 * 1_024;
const MAX_SEARCH_RESPONSE_BYTES = 1_024 * 1_024;
const UPSTREAM_TIMEOUT_MS = 8_000;
const EMBEDDINGS_URL =
  'https://ai-gateway.ugotit.pl/openai/deployments/text-embedding-3-large/embeddings?api-version=2023-05-15';

function json(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

function hasValidBearer(request, expected) {
  if (typeof expected !== 'string' || expected.length < 32) return false;
  const authorization = request.headers.get('authorization') ?? '';
  const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(authorization);
  if (!match) return false;
  const provided = Buffer.from(match[1]);
  const expectedBytes = Buffer.from(expected);
  return provided.length === expectedBytes.length && timingSafeEqual(provided, expectedBytes);
}

async function readLimitedBody(request) {
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > MAX_BODY_BYTES) return { error: 'too_large' };
  if (!request.body) return { error: 'invalid' };

  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BODY_BYTES) {
      await reader.cancel();
      return { error: 'too_large' };
    }
    chunks.push(value);
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(body) };
}

async function readJsonResponse(response, maximumBytes) {
  if (!response.body) throw new Error('empty_upstream_body');
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maximumBytes) {
      await reader.cancel();
      throw new Error('upstream_body_too_large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function parseRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.some((key) => !['query', 'limit'].includes(key))) return null;
  if (typeof value.query !== 'string') return null;
  const query = value.query.trim();
  if (query.length < 2 || query.length > 500) return null;
  const limit = value.limit === undefined ? MAX_PRODUCT_RESULTS : value.limit;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) return null;
  return { query, limit: Math.min(limit, MAX_PRODUCT_RESULTS) };
}

function createPostgrestJwt(secret) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      role: POSTGREST_SEARCH_ROLE,
      iss: POSTGREST_JWT_ISSUER,
      aud: POSTGREST_JWT_AUDIENCE,
      jti: randomUUID(),
      iat: now,
      exp: now + 60,
    }),
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = createHmac('sha256', secret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}

function getServiceUrl(value, allowLocalHttp = false) {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const url = new URL(value);
    if (
      (url.protocol !== 'https:' &&
        !(allowLocalHttp && url.origin === 'http://postgrest:3000')) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== '/' && url.pathname !== '')
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

async function callSearchRpc(url, secret, operation, parameters, fetchImpl) {
  const response = await fetchImpl(new URL(`/rpc/${operation}`, url), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${createPostgrestJwt(secret)}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(parameters),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('search_upstream');
  const rows = await readJsonResponse(response, MAX_SEARCH_RESPONSE_BYTES);
  if (!Array.isArray(rows)) throw new Error('search_contract');
  return rows;
}

export async function searchCatalog(criteria, env = process.env, fetchImpl = fetch) {
  const local = env.SMARTOFFER_ALLOW_LOCAL_HTTP === '1' &&
    env.SMARTOFFER_PUBLIC_ORIGIN === 'http://127.0.0.1:3100';
  const url = getServiceUrl(env.POSTGREST_SERVICE_URL, local);
  const secret = env.POSTGREST_JWT_SECRET;
  if (!url || typeof secret !== 'string' || secret.length < 32) throw new Error('search_config');
  const excludeTerms = Array.isArray(criteria.excludeTerms)
    ? criteria.excludeTerms.filter((term) => typeof term === 'string' && /^[a-z0-9]{2,40}$/.test(term)).slice(0, 10)
    : [];
  const rows = await callSearchRpc(url, secret, 'search_catalog', {
    terms: criteria.terms,
    exact_sku: criteria.sku,
    required_application: criteria.application,
    max_price_cents: criteria.maxPriceCents,
    match_limit: 5,
    exclude_terms: excludeTerms,
  }, fetchImpl);
  return rows.slice(0, 5).flatMap((row) => {
    const product = toProductDto({ ...row, podobienstwo: 0 });
    if (!product) return [];
    const { sku, name, description, price } = product;
    return [{
      sku, name, description, price,
      application: ['indoor', 'outdoor', 'both'].includes(row.application) ? row.application : null,
      unit: typeof row.unit === 'string' && row.unit.length >= 1 && row.unit.length <= 32
        ? row.unit : null,
      vatBasisPoints: Number.isInteger(row.vat_basis_points) &&
        row.vat_basis_points >= 0 && row.vat_basis_points <= 10000 ? row.vat_basis_points : null,
    }];
  });
}

function toProductDto(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  if (typeof row.sku !== 'string' || !row.sku.trim() || row.sku.length > 100) return null;
  if (typeof row.nazwa !== 'string' || !row.nazwa.trim() || row.nazwa.length > 1_000) return null;

  const description = typeof row.opis === 'string' ? row.opis.slice(0, 10_000) : null;
  let price = null;
  if (typeof row.cena === 'number' && Number.isFinite(row.cena) && row.cena >= 0) {
    price = String(row.cena);
  } else if (
    typeof row.cena === 'string' &&
    /^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(row.cena)
  ) {
    price = row.cena;
  }

  const similarity = Number(row.podobienstwo);
  if (!Number.isFinite(similarity) || similarity < -1 || similarity > 1) return null;

  return {
    sku: row.sku.trim(),
    name: row.nazwa.trim(),
    description,
    price,
    similarity,
  };
}

function readConfig(env) {
  const dimensions = Number(env.SMARTOFFER_EMBEDDING_DIMENSIONS);
  const secret = env.POSTGREST_JWT_SECRET;
  const gatewayKey = env.AI_GATEWAY_KEY;
  const postgrestUrl = getServiceUrl(env.POSTGREST_SERVICE_URL);
  if (
    dimensions !== EMBEDDING_DIMENSIONS ||
    typeof secret !== 'string' ||
    secret.length < 32 ||
    typeof gatewayKey !== 'string' ||
    gatewayKey.length < 8 ||
    !postgrestUrl
  ) {
    return null;
  }
  return { dimensions, secret, gatewayKey, postgrestUrl };
}

export async function handleProductSearch(request, options = {}) {
  const env = options.env ?? process.env;
  const search = options.search ?? searchSemanticCatalogMcp;
  const logger = options.logger ?? console;
  const requestId = randomUUID();

  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405, { allow: 'POST' });
  }
  if (!hasValidBearer(request, env.SMARTOFFER_SEARCH_TOKEN)) {
    return json({ error: 'Unauthorized' }, 401);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return json({ error: 'Unsupported media type' }, 415);
  }

  let read;
  try {
    read = await readLimitedBody(request);
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (read.error === 'too_large') return json({ error: 'Request too large' }, 413);
  if (read.error) return json({ error: 'Invalid request' }, 400);

  let body;
  try {
    body = JSON.parse(read.text);
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  const input = parseRequest(body);
  if (!input) return json({ error: 'Invalid request' }, 400);

  try {
    const products = await search(input, env);
    return json({ products }, 200, { 'x-request-id': requestId });
  } catch (error) {
    if (error?.message === 'search_config') return json({ error: 'Search is not configured' }, 503);
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    logger.error?.('[product-search] upstream failure', { requestId, errorName });
    return json({ error: 'Product search is temporarily unavailable', requestId }, 502);
  }
}

// MCP data-plane adapter. Only the catalog service receives these credentials.
export async function searchSemanticCatalog(input, env, fetchImpl = fetch) {
  const config = readConfig(env);
  if (!config) throw new Error('search_config');
  const embeddingResponse = await fetchImpl(EMBEDDINGS_URL, {
    method: 'POST',
    headers: { 'api-key': config.gatewayKey, 'content-type': 'application/json' },
    body: JSON.stringify({ input: input.query, dimensions: config.dimensions }),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    redirect: 'error',
  });
  if (!embeddingResponse.ok) throw new Error('embedding_upstream');
  const embeddingPayload = await readJsonResponse(embeddingResponse, MAX_EMBEDDING_RESPONSE_BYTES);
  const embedding = embeddingPayload?.data?.[0]?.embedding;
  if (
    !Array.isArray(embedding) ||
    embedding.length !== config.dimensions ||
    !embedding.every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    throw new Error('embedding_contract');
  }

  const rows = await callSearchRpc(config.postgrestUrl, config.secret, 'match_products', {
    query_embedding: `[${embedding.join(',')}]`,
    match_limit: input.limit,
  }, fetchImpl);
  return rows.slice(0, input.limit).map(toProductDto).filter(Boolean);
}
