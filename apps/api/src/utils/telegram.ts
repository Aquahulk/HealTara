import { timingSafeEqual } from 'crypto';

export function telegramConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_WEBHOOK_SECRET);
}
export function verifyTelegramSecret(header: string | undefined) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET || '';
  if (!secret || !header) return false;
  const a = Buffer.from(secret), b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}
function allowed(id: unknown, env: string) {
  const list = (process.env[env] || '').split(',').map(s => s.trim()).filter(Boolean);
  return !list.length || list.includes(String(id));
}
export function telegramAllowed(chatId: unknown, userId: unknown) {
  // Internal team group: if this chat is explicitly allowlisted, every member
  // of that group may talk to the bot (not just one allowlisted user).
  // Private/other chats still require an allowlisted user.
  const chats = (process.env.TELEGRAM_ALLOWED_CHAT_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
  if (chats.length && chats.includes(String(chatId))) return true;
  if (chats.length) return false;
  return allowed(userId, 'TELEGRAM_ALLOWED_USER_IDS');
}
export async function sendTelegram(chatId: number | string, text: string, replyTo?: number) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, reason: 'not_configured' };
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, reply_to_message_id: replyTo, disable_web_page_preview: true }),
  });
  return { ok: r.ok, status: r.status };
}
export function telegramReply(raw: string, counts?: { doctors: number; hospitals: number; appointments: number }) {
  const text = raw.trim().toLowerCase().replace(/@healtara_bot/g, '').trim();
  const cmd = text.split(/\s+/)[0];
  if (!cmd) return 'Hi 👋 HealTara internal team bot is active 🏥\nSend /help for commands, or just tell me what you need.';
  if (['hi','hello','hey','namaste'].includes(cmd)) return 'Hi 👋 HealTara internal team bot is active 🏥\nSend /help for commands.';
  if (cmd === '/start' || cmd === '/help') return 'HealTara Internal Bot 🏥\n/status — platform status\n/leads — outreach leads\n/instagram — Instagram status\n/website — website links\n/help — commands';
  if (cmd === '/status') return `HealTara Status ✅\nDoctors: ${counts?.doctors ?? '—'}\nHospitals: ${counts?.hospitals ?? '—'}\nAppointments: ${counts?.appointments ?? '—'}\nAPI: live`;
  if (cmd === '/leads') return 'Leads 📩\nSatna outreach mailed. Check Show Interest responses in owner dashboard / sheet. New leads will be tracked by team.';
  if (cmd === '/instagram') return 'Instagram 📸\n@healtara_official\nDaily reel ~7 PM, target 1k followers by 1 Feb. Insights tracked daily.';
  if (cmd === '/website') return 'Website 🌐\nhttps://heal-tara-web-zeds-projects-58878cb7.vercel.app\nAPI: https://healtara.onrender.com';
  return null;
}
