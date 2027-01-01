// 💬 Comments/reviews: proxied to the authenticated Express API.
// (Previously this handler wrote directly to the DB with client-supplied
// name/email/userId and is_verified=true — an impersonation hole.)
import { NextRequest } from 'next/server';
import { proxyToApi } from '@/lib/server-api-proxy';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return proxyToApi(request, '/api/comments');
}
export async function POST(request: NextRequest) {
  return proxyToApi(request, '/api/comments');
}
export async function PATCH(request: NextRequest) {
  return proxyToApi(request, '/api/comments');
}
export async function PUT(request: NextRequest) {
  return proxyToApi(request, '/api/comments');
}
export async function DELETE(request: NextRequest) {
  return proxyToApi(request, '/api/comments');
}
