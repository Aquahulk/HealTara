import { NextResponse } from 'next/server';
// Disabled: direct-DB debug routes removed from web tier (security/perf).
// Data must go through the API service with auth + cache controls.
export const dynamic = 'force-dynamic';
export async function GET() { return NextResponse.json({ error: 'Not found' }, { status: 404 }); }
export async function POST() { return NextResponse.json({ error: 'Not found' }, { status: 404 }); }
