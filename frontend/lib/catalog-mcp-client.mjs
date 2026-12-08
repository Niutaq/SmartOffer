import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { application, checkedProducts, getInput, matchInput, maxPriceCents, searchInput, serviceToken } from '../catalog-mcp/contract.mjs';

const ENDPOINT = 'http://catalog-mcp:3002/mcp';
const DEADLINE_MS = 20_000;
// Includes both MCP structured content and its text representation.
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function privateFetch(token, deadline) {
  return async (url, init) => {
    if (String(url) !== ENDPOINT || !['POST', 'GET'].includes(init.method)) throw new Error('Invalid MCP request');
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${token}`);
    const response = await fetch(ENDPOINT, {
      ...init, headers, cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.any([deadline, ...(init.signal ? [init.signal] : [])]),
    });
    // Error bodies and redirects from the peer never reach the SDK. There
    // is deliberately no long-running server-initiated SSE stream.
    if (!response.ok || response.status === 202) {
      await response.body?.cancel();
      return new Response(null, { status: response.status });
    }
    if (init.method !== 'POST' || response.status !== 200 || !response.body ||
        !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
        Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
      await response.body?.cancel();
      throw new Error('Invalid MCP response');
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new Error('Oversized MCP response');
      chunks.push(chunk);
    }
    return new Response(Buffer.concat(chunks, bytes), { headers: { 'content-type': 'application/json' } });
  };
}

async function call(name, args, env) {
  const token = serviceToken(env);
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  const transport = new StreamableHTTPClientTransport(new URL(ENDPOINT), { fetch: privateFetch(token, deadline) });
  const client = new Client({ name: 'smartoffer-frontend', version: '1.0.0' });
  const options = { timeout: DEADLINE_MS, signal: deadline };
  try {
    await client.connect(transport, options);
    if (!client.getServerCapabilities()?.tools) throw new Error('Missing tools capability');
    const result = await client.callTool({ name, arguments: args }, undefined, options);
    if (result.isError) throw new Error('Catalog tool failed');
    return checkedProducts(name, args, result.structuredContent);
  } catch {
    throw new Error('Catalog MCP unavailable');
  } finally {
    await client.close();
  }
}

export async function searchCatalogMcp(criteria, env = process.env) {
  if (criteria.sku != null) {
    const args = getInput.parse({ sku: criteria.sku });
    // The exact-SKU tool only accepts a SKU. Preserve the RPC's application
    // and price behavior when a chat turn contains both a SKU and filters.
    const required = application.parse(criteria.application);
    const cents = maxPriceCents.parse(criteria.maxPriceCents);
    const products = await call('get_product', args, env);
    return products.filter((p) => (!required || p.application === required || p.application === 'both') &&
      (cents == null || (p.price !== null && Number(p.price) <= cents / 100)));
  }
  // Session bookkeeping and caller-provided identity never cross the boundary.
  const { terms, application: use, maxPriceCents: cents, excludeTerms } = criteria;
  return call('search_catalog', searchInput.parse({ terms, application: use, maxPriceCents: cents, excludeTerms }), env);
}

export async function searchSemanticCatalogMcp(input, env = process.env) {
  return call('match_products', matchInput.parse(input), env);
}
