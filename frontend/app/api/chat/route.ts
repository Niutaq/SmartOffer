import { handleCatalogChat } from '@/lib/catalog-chat.mjs';

export const runtime = 'nodejs';

export function GET(request: Request) {
  return handleCatalogChat(request);
}

export function POST(request: Request) {
  return handleCatalogChat(request);
}

export function DELETE(request: Request) {
  return handleCatalogChat(request);
}
