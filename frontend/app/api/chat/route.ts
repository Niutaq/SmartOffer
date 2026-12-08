import { handleCatalogChat } from '@/lib/catalog-chat.mjs';
import { after } from 'next/server';

export const runtime = 'nodejs';

export function GET(request: Request) {
  return handleCatalogChat(request);
}

export function POST(request: Request) {
  return handleCatalogChat(request, after);
}

export function DELETE(request: Request) {
  return handleCatalogChat(request);
}
