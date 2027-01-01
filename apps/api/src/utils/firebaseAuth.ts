// Firebase ID-token verification without the firebase-admin dependency.
// Verifies RS256 signature against Google's securetoken JWKS and checks
// iss/aud/exp. The phone number and uid are taken ONLY from the verified
// claims — never from client-supplied body fields (previously anyone
// could POST any firebaseUid+phone and be logged in as that patient).
import crypto from 'crypto';

export interface FirebaseClaims {
  uid: string;
  phoneNumber: string | null;
  email: string | null;
}

function projectId(): string {
  // Public project identifier (also shipped in the web client config).
  return process.env.FIREBASE_PROJECT_ID || 'healtara-70c2a';
}

let jwksCache: { keys: any[]; fetchedAt: number } | null = null;
const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

async function getJwks(): Promise<any[]> {
  const now = Date.now();
  if (jwksCache && now - jwksCache.fetchedAt < 60 * 60 * 1000) return jwksCache.keys;
  const res = await fetch(JWKS_URL, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('Unable to fetch Firebase signing keys');
  const data: any = await res.json();
  jwksCache = { keys: Array.isArray(data?.keys) ? data.keys : [], fetchedAt: now };
  return jwksCache.keys;
}

function b64urlToBuffer(input: string): Buffer {
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/** Throws on any verification failure (fail closed). */
export async function verifyFirebaseIdToken(idToken: unknown): Promise<FirebaseClaims> {
  if (typeof idToken !== 'string' || idToken.split('.').length !== 3) {
    throw new Error('Missing or malformed Firebase ID token');
  }
  const [headerB64, payloadB64, signatureB64] = idToken.split('.');
  const header = JSON.parse(b64urlToBuffer(headerB64).toString('utf8'));
  const payload = JSON.parse(b64urlToBuffer(payloadB64).toString('utf8'));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unexpected token header');

  const keys = await getJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Unknown Firebase signing key');
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' } as any);
  const verified = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    publicKey,
    b64urlToBuffer(signatureB64),
  );
  if (!verified) throw new Error('Invalid Firebase token signature');

  const pid = projectId();
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.iss !== `https://securetoken.google.com/${pid}`) throw new Error('Invalid token issuer');
  if (payload.aud !== pid) throw new Error('Invalid token audience');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('Firebase token expired');
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) throw new Error('Invalid token issued-at');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Invalid token subject');

  return {
    uid: payload.sub,
    phoneNumber: typeof payload.phone_number === 'string' ? payload.phone_number : null,
    email: typeof payload.email === 'string' ? payload.email : null,
  };
}

/** Compare phone numbers by their last 10 digits (country-code tolerant). */
export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const digits = (v: string | null | undefined) => String(v || '').replace(/\D/g, '').slice(-10);
  const da = digits(a);
  const db = digits(b);
  return da.length === 10 && da === db;
}
