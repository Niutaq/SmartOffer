import { Buffer } from 'node:buffer';
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as operations from '../lib/product-search.mjs';
import { checkedProducts, serviceToken, tools } from './contract.mjs';

const MAX_BODY_BYTES = 8192;
const UPSTREAM_DEADLINE_MS = 18_000; // Semantic search has two individually timed upstream calls.
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function catalogServer({ catalog, env, fetchImpl }) {
  const server = new McpServer({ name: 'smartoffer-catalog', version: '1.0.0' }, { maxToolInputElements: 32 });
  const run = {
    search_catalog: (args) => catalog.searchCatalog({
      terms: args.terms, sku: null, application: args.application ?? null,
      maxPriceCents: args.maxPriceCents ?? null, excludeTerms: args.excludeTerms ?? [],
    }, env, fetchImpl),
    get_product: ({ sku }) => catalog.searchCatalog({
      terms: [], sku, application: null, maxPriceCents: null, excludeTerms: [],
    }, env, fetchImpl),
    match_products: (args) => catalog.searchSemanticCatalog(args, env, fetchImpl),
  };
  for (const [name, definition] of Object.entries(tools)) {
    const { inputSchema, outputSchema, description, publicProduct, maxResults } = definition;
    server.registerTool(name, { inputSchema, outputSchema, description, annotations }, async (args) => {
      try {
        const rows = await run[name](args);
        if (!Array.isArray(rows) || rows.length > maxResults) throw new Error('Invalid result count');
        const products = rows.map((row) => publicProduct.parse(row));
        checkedProducts(name, args, { products });
        const structuredContent = { products };
        return { structuredContent, content: [{ type: 'text', text: JSON.stringify(structuredContent) }] };
      } catch {
        return { isError: true, content: [{ type: 'text', text: 'Catalog temporarily unavailable' }] };
      }
    });
  }
  return server;
}

function reject(res, status, message, headers = {}, code = -32000) {
  res.writeHead(status, { 'content-type': 'application/json', connection: 'close', ...headers });
  res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }));
}

async function readMessage(req, res) {
  const chunks = [];
  let bytes = 0;
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
    return reject(res, 413, 'Request too large');
  }
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) return reject(res, 413, 'Request too large');
    chunks.push(chunk);
  }
  try {
    const message = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (message && typeof message === 'object' && !Array.isArray(message)) return message;
    return reject(res, 400, 'Expected one JSON-RPC message', {}, -32600);
  } catch {
    return reject(res, 400, 'Invalid JSON', {}, -32700);
  }
}

// Credentials and the only adapters capable of reaching the data plane live
// in this process. Starting without a valid MCP credential fails closed.
export function createCatalogHttpServer({ env = process.env, fetchImpl = globalThis.fetch, catalog = operations } = {}) {
  const bearer = Buffer.from(`Bearer ${serviceToken(env)}`);
  const http = createServer({ headersTimeout: 5_000, requestTimeout: 10_000, maxHeaderSize: 8192 }, async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    try {
      if (req.url === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
        return;
      }
      if (req.url !== '/mcp') return reject(res, 404, 'Not found');
      // Private, machine-to-machine endpoint: no browser origins or CORS.
      if (req.headers.origin !== undefined) return reject(res, 403, 'Origin not permitted');
      const provided = Buffer.from(req.headers.authorization ?? '');
      if (provided.length !== bearer.length || !timingSafeEqual(provided, bearer)) {
        return reject(res, 401, 'Unauthorized', { 'www-authenticate': 'Bearer' });
      }
      if (req.method !== 'POST') return reject(res, 405, 'Method not allowed', { allow: 'POST' });
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
        return reject(res, 415, 'Expected application/json');
      }
      const message = await readMessage(req, res);
      if (!message || res.destroyed) return;

      const disconnected = new globalThis.AbortController();
      const deadline = globalThis.AbortSignal.timeout(UPSTREAM_DEADLINE_MS);
      const scopedFetch = (url, init) => fetchImpl(url, {
        ...init, signal: globalThis.AbortSignal.any([disconnected.signal, deadline, ...(init?.signal ? [init.signal] : [])]),
      });
      const server = catalogServer({ catalog, env, fetchImpl: scopedFetch });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.once('close', () => {
        disconnected.abort();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, message);
    } catch {
      if (!res.headersSent && !res.destroyed) reject(res, 500, 'Internal server error', {}, -32603);
    }
  });
  http.setTimeout(20_000);
  return http;
}

if (import.meta.main) {
  const http = createCatalogHttpServer();
  http.listen(3002, '0.0.0.0');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => http.close());
}
