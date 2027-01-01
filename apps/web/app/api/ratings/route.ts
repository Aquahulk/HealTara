// ⭐ Ratings aggregate: proxied to the Express API so the average/count is
// computed in exactly one place (top-level rated reviews only, replies
// excluded). Posting a rating is posting a review, so POST goes to the
// authenticated comments endpoint.
import { NextRequest } from 'next/server';
import { proxyToApi } from '@/lib/server-api-proxy';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return proxyToApi(request, '/api/ratings');
}
export async function POST(request: NextRequest) {
  return proxyToApi(request, '/api/comments');
}
