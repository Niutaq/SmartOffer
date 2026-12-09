import { handleTesterAuth } from '@/lib/tester-auth.mjs';

export const runtime = 'nodejs';

export function GET(request: Request) {
  return handleTesterAuth(request);
}

export function POST(request: Request) {
  return handleTesterAuth(request);
}

export function DELETE(request: Request) {
  return handleTesterAuth(request);
}
