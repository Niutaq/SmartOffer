import { z } from 'zod/v4';

// These bounds mirror search_catalog's SQL contract. Only positive filters
// which the RPC actually implements are advertised to MCP consumers.
const term = z.string().regex(/^[a-z0-9]{2,40}$/);
export const application = z.enum(['indoor', 'outdoor']).nullish();
export const maxPriceCents = z.number().int().min(1).max(100_000_000).nullish();
export const searchInput = z.strictObject({
  terms: z.array(term).min(1).max(10),
  application,
  maxPriceCents,
  excludeTerms: z.array(term).max(10).optional(),
});
export const getInput = z.strictObject({
  sku: z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,39}$/),
});
export const matchInput = z.strictObject({
  query: z.string().trim().min(2).max(500),
  limit: z.number().int().min(1).max(10).default(10),
});

const publicFields = {
  sku: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(1_000),
  description: z.string().max(10_000).nullable(),
  price: z.string().max(100).regex(/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/).nullable(),
};
const catalogProduct = z.strictObject({
  ...publicFields,
  application: z.enum(['indoor', 'outdoor', 'both']).nullable(),
  unit: z.string().min(1).max(32).nullable(),
  vatBasisPoints: z.number().int().min(0).max(10_000).nullable(),
});
const semanticProduct = z.strictObject({
  ...publicFields,
  similarity: z.number().min(-1).max(1),
});

function tool(inputSchema, product, maxResults, description) {
  return {
    inputSchema, description, maxResults,
    // Drop unlisted adapter fields before writing *either* MCP content form.
    publicProduct: z.object(product.shape),
    outputSchema: z.strictObject({ products: z.array(product).max(maxResults) }),
  };
}
export const tools = {
  search_catalog: tool(searchInput, catalogProduct, 5, 'Search catalog products by terms and filters.'),
  get_product: tool(getInput, catalogProduct, 1, 'Look up one product by exact catalog SKU.'),
  match_products: tool(matchInput, semanticProduct, 10, 'Find catalog products by natural-language similarity.'),
};

export function checkedProducts(name, args, value) {
  const { products } = tools[name].outputSchema.parse(value);
  if ((name === 'get_product' && products.some((p) => p.sku !== args.sku)) ||
      (name === 'match_products' && products.length > args.limit)) {
    throw new Error('Invalid catalog result');
  }
  return products;
}

export function serviceToken(env) {
  const token = env?.SMARTOFFER_MCP_TOKEN;
  if (typeof token !== 'string' || token.length < 32 || token.length > 1024 ||
      !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    throw new Error('Catalog MCP token is not configured');
  }
  return token;
}
