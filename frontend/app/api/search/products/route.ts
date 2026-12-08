import { handleProductSearch } from '@/lib/product-search.mjs';

export const runtime = 'nodejs';
export const maxDuration = 20;

export async function POST(request: Request) {
  return handleProductSearch(request);
}

export async function GET() {
  return Response.json({ error: 'Method not allowed' }, { status: 405, headers: { allow: 'POST' } });
}
