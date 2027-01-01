// Shared security helpers: JWT secret handling, response sanitisation,
// origin allow-listing, security headers and in-memory rate limiting.
// No new dependencies (free-tier friendly).
import { Request, Response, NextFunction } from 'express';

/**
 * Single source of truth for the JWT secret.
 * Fail closed in production: a missing JWT_SECRET must never silently
 * fall back to a guessable default (that would let anyone forge tokens).
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET is not configured (min 16 chars)');
  }
  return secret || 'dev-only-insecure-secret';
}

/** Recursively remove password hashes (and similar) from any payload. */
const SENSITIVE_KEYS = new Set(['password', 'passwordHash', 'hashedPassword']);
export function stripSensitive(value: any, seen = new WeakSet()): any {
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) stripSensitive(item, seen);
    return value;
  }
  for (const key of Object.keys(value)) {
    if (SENSITIVE_KEYS.has(key)) {
      delete value[key];
    } else {
      stripSensitive(value[key], seen);
    }
  }
  return value;
}

/** Express middleware: every JSON response is scrubbed before sending. */
export function sanitizeJsonResponses(_req: Request, res: Response, next: NextFunction) {
  const originalJson = res.json.bind(res);
  res.json = ((body: any) => originalJson(stripSensitive(body))) as any;
  next();
}

const DEFAULT_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:3003',
  'https://healtara.com',
  'https://www.healtara.com',
  'https://api.healtara.com',
  'https://healtara.onrender.com',
];

/**
 * Exact-origin allow list. Previously any *.vercel.app / any origin
 * containing "healtara.com" was trusted with credentials, which lets a
 * look-alike site make credentialed calls. Only this project's Vercel
 * deployments, healtara.com subdomains (microsites) and explicit
 * CORS_ORIGINS entries are allowed now.
 */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // non-browser clients (curl, health checks)
  const envOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (DEFAULT_ORIGINS.includes(origin) || envOrigins.includes(origin)) return true;
  if (/^https?:\/\/[a-z0-9-]+\.localhost(:\d+)?$/.test(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.healtara\.com$/.test(origin)) return true;
  // This project's Vercel production/preview URLs only.
  if (/^https:\/\/heal-tara[a-z0-9-]*\.vercel\.app$/.test(origin)) return true;
  return false;
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.removeHeader('X-Powered-By');
  next();
}

interface Bucket { count: number; resetAt: number }

/**
 * Small fixed-window per-IP rate limiter. In-memory is fine for the
 * single free-tier instance; limits are generous so shared NATs
 * (hospital Wi-Fi) are not locked out, while credential stuffing and
 * write spam are slowed down.
 */
export function rateLimit(opts: { windowMs: number; max: number; keyPrefix: string }) {
  const buckets = new Map<string, Bucket>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    // Opportunistic cleanup so the map cannot grow unbounded.
    if (buckets.size > 10000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const key = `${opts.keyPrefix}:${ip}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > opts.max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ message: 'Too many requests. Please try again later.' });
    }
    return next();
  };
}

/** Clamp pagination params so pageSize=100000 / negative offsets cannot DoS. */
export function clampPage(value: unknown, fallback = 1): number {
  const n = parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10000) : fallback;
}
export function clampPageSize(value: unknown, fallback = 30, max = 100): number {
  const n = parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
}
