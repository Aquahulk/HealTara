// WhatsApp Business Cloud API integration (ready-to-activate).
// Utility messages only (appointment confirmation/reminder). No marketing.
// Graceful no-op until WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID are set,
// and only sends to patients who explicitly opted in.
import crypto from 'crypto';

export interface WhatsAppConfig {
  token?: string;
  phoneNumberId?: string;
  verifyToken?: string;
  appSecret?: string;
  confirmationTemplate: string;
  reminderTemplate: string;
  language: string;
  apiVersion: string;
}

export function getWhatsAppConfig(): WhatsAppConfig {
  return {
    token: process.env.WHATSAPP_TOKEN || undefined,
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || undefined,
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || undefined,
    appSecret: process.env.WHATSAPP_APP_SECRET || undefined,
    confirmationTemplate: process.env.WHATSAPP_TEMPLATE_CONFIRMATION || 'appointment_confirmation',
    reminderTemplate: process.env.WHATSAPP_TEMPLATE_REMINDER || 'appointment_reminder',
    language: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en',
    apiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0',
  };
}

export function isWhatsAppConfigured(): boolean {
  const c = getWhatsAppConfig();
  return Boolean(c.token && c.phoneNumberId);
}

export function whatsappHealth() {
  const c = getWhatsAppConfig();
  return {
    configured: isWhatsAppConfigured(),
    webhookVerifyConfigured: Boolean(c.verifyToken),
    signatureVerificationConfigured: Boolean(c.appSecret),
    templates: { confirmation: c.confirmationTemplate, reminder: c.reminderTemplate, language: c.language },
    mode: isWhatsAppConfigured() ? 'active' : 'no-op (env vars not set)',
  };
}

/** Normalize to WhatsApp format: country code + number, digits only. Defaults India +91 for 10-digit. */
export function normalizeWhatsAppNumber(raw?: string | null): string | null {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) digits = `91${digits.slice(1)}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

export type WhatsAppSendResult =
  | { status: 'sent'; messageId?: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: string };

async function sendTemplate(to: string | null, template: string, params: string[]): Promise<WhatsAppSendResult> {
  const c = getWhatsAppConfig();
  if (!c.token || !c.phoneNumberId) return { status: 'skipped', reason: 'whatsapp_not_configured' };
  const number = normalizeWhatsAppNumber(to);
  if (!number) return { status: 'skipped', reason: 'invalid_phone' };
  try {
    const res = await fetch(`https://graph.facebook.com/${c.apiVersion}/${c.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: number,
        type: 'template',
        template: {
          name: template,
          language: { code: c.language },
          components: params.length
            ? [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: String(text).slice(0, 200) })) }]
            : [],
        },
      }),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) return { status: 'failed', reason: body?.error?.message || `http_${res.status}` };
    return { status: 'sent', messageId: body?.messages?.[0]?.id };
  } catch (e: any) {
    return { status: 'failed', reason: e?.message || 'network_error' };
  }
}

export interface AppointmentWhatsAppDetails {
  patientPhone?: string | null;
  patientName?: string | null;
  doctorName?: string | null;
  date: string;
  time: string;
  optedIn: boolean;
}

// Template body params order: {{1}} patient name, {{2}} doctor, {{3}} date, {{4}} time
export async function sendAppointmentConfirmation(d: AppointmentWhatsAppDetails): Promise<WhatsAppSendResult> {
  if (!d.optedIn) return { status: 'skipped', reason: 'not_opted_in' };
  const c = getWhatsAppConfig();
  return sendTemplate(d.patientPhone || null, c.confirmationTemplate, [
    d.patientName || 'Patient', d.doctorName || 'your doctor', d.date, d.time,
  ]);
}

export async function sendAppointmentReminder(d: AppointmentWhatsAppDetails): Promise<WhatsAppSendResult> {
  if (!d.optedIn) return { status: 'skipped', reason: 'not_opted_in' };
  const c = getWhatsAppConfig();
  return sendTemplate(d.patientPhone || null, c.reminderTemplate, [
    d.patientName || 'Patient', d.doctorName || 'your doctor', d.date, d.time,
  ]);
}

/** Meta webhook verification handshake. Returns challenge or null. */
export function verifyWebhook(query: Record<string, any>): string | null {
  const c = getWhatsAppConfig();
  if (!c.verifyToken) return null;
  if (query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === c.verifyToken) {
    return String(query['hub.challenge'] || '');
  }
  return null;
}

/** Verify X-Hub-Signature-256 when WHATSAPP_APP_SECRET is set. */
export function verifyWebhookSignature(rawBody: Buffer | string, signature?: string): boolean {
  const c = getWhatsAppConfig();
  if (!c.appSecret) return true; // not configured; caller should still only ack/log
  if (!signature) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', c.appSecret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}
