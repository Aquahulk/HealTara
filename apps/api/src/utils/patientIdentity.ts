// Walk-in patient identity: a real phone and/or email is the identity.
// Never invent a throwaway `walkin.*@local` account again.
export function normalizeIndianPhone(raw?: string | null): string | null {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return `+91${digits}`;
}
export function phoneVariants(normalized: string): string[] {
  const d = normalized.replace(/\D/g, '').slice(-10);
  return Array.from(new Set([normalized, `91${d}`, d, `0${d}`, `+91 ${d}`, `+91-${d}`]));
}
export function normalizeEmail(raw?: string | null): string | null {
  if (!raw) return null;
  const email = String(raw).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  if (email.endsWith('@local') || email.startsWith('walkin.')) return null;
  return email;
}
// users.email is NOT NULL + unique in the current schema, so a phone-only
// walk-in still needs a deterministic placeholder. It is derived from the
// real phone (same person = same row, records fetchable by phone), is not
// a deliverable address, and canLogin stays false until they register.
export function phoneOnlyEmail(normalizedPhone: string): string {
  return `patient${normalizedPhone.replace(/\D/g, '')}@phone.healtara.local`;
}
export function isPlaceholderEmail(email?: string | null): boolean {
  return !!email && (email.startsWith('walkin.') || email.endsWith('@phone.healtara.local'));
}
