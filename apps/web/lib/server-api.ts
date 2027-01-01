// Server-side API access for SSR/ISR pages.
// Previously microsites built the API host from NEXT_PUBLIC_API_URL and
// fell back to '' on the server, so fetch('/api/...') failed and pages
// rendered "0 Doctors" / not-found. Always resolve an absolute base.
export function serverApiBase(): string {
  const env = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_API_BASE_URL;
  const isProd = process.env.NODE_ENV === 'production';
  // A localhost API URL in production is always a misconfiguration
  // (e.g. a stray .env.local); it made every microsite render empty.
  if (env && !(isProd && /localhost|127\.0\.0\.1/.test(env))) {
    return env.replace(/\/$/, '');
  }
  return isProd ? 'https://healtara.onrender.com' : 'http://localhost:3001';
}

export type FetchResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; data: null };

/**
 * Fetch JSON with a timeout and one retry (Render free tier cold starts
 * can take >10s; a single failed fetch must not render an empty page).
 * `revalidate` enables ISR caching for public data.
 */
export async function fetchJson<T>(
  path: string,
  opts: { revalidate?: number; timeoutMs?: number; retries?: number } = {},
): Promise<FetchResult<T>> {
  const { revalidate = 60, timeoutMs = 20000, retries = 1 } = opts;
  let lastStatus = 0;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(`${serverApiBase()}${path}`, {
        next: { revalidate },
        signal: AbortSignal.timeout(timeoutMs),
      } as RequestInit);
      lastStatus = res.status;
      if (res.ok) return { ok: true, status: res.status, data: (await res.json()) as T };
      // Definitive client errors (404 etc.) are not retried.
      if (res.status < 500) return { ok: false, status: res.status, data: null };
    } catch (e) {
      console.error('[server-api] fetch failed', path, serverApiBase(), e);
      lastStatus = 0;
    }
  }
  return { ok: false, status: lastStatus, data: null };
}
