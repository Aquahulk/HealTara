// Server-side proxy for Next route handlers that must NOT talk to the
// database directly. Reviews/ratings used to be written straight to Postgres
// from here with client-supplied name/email/userId and is_verified=true.
// They now go through the Express API, which authenticates the JWT, derives
// the reviewer identity server-side, dedupes reviews and computes the
// verified flag from real appointments.
import { NextRequest, NextResponse } from 'next/server';

function apiBase(): string {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '');
  return process.env.NODE_ENV === 'production'
    ? 'https://healtara.onrender.com'
    : 'http://localhost:3001';
}

export async function proxyToApi(
  request: NextRequest,
  apiPath: string,
): Promise<NextResponse> {
  const url = new URL(request.url);
  const target = `${apiBase()}${apiPath}${url.search}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const auth = request.headers.get('authorization');
  if (auth) headers.Authorization = auth;

  let body: string | undefined;
  if (!['GET', 'HEAD'].includes(request.method)) {
    body = await request.text().catch(() => '');
    if (!body) body = undefined;
  }

  try {
    const resp = await fetch(target, { method: request.method, headers, body, cache: 'no-store' });
    const text = await resp.text();
    let data: any;
    try { data = JSON.parse(text); } catch { data = { error: text || 'Upstream error' }; }
    return NextResponse.json(data, { status: resp.status });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Reviews service unavailable. Please try again.' },
      { status: 502 },
    );
  }
}
