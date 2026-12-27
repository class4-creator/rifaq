import crypto from 'node:crypto';
import QRCode from 'qrcode';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(base32: string): Buffer {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function computeTotpCode(base32Secret: string, counterOffset = 0, stepSeconds = 30): string {
  const key = decodeBase32(base32Secret);
  const counter = Math.floor(Date.now() / 1000 / stepSeconds) + counterOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));

  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCodeWithStep(
  base32Secret: string,
  code: string
): { valid: boolean; step: number | null } {
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return { valid: false, step: null };

  const currentStep = Math.floor(Date.now() / 1000 / 30);
  for (const offset of [-1, 0, 1]) {
    const expected = computeTotpCode(base32Secret, offset);
    if (
      crypto.timingSafeEqual(Buffer.from(normalized, 'utf8'), Buffer.from(expected, 'utf8'))
    ) {
      return { valid: true, step: currentStep + offset };
    }
  }
  return { valid: false, step: null };
}

export function verifyTotpCode(base32Secret: string, code: string): boolean {
  return verifyTotpCodeWithStep(base32Secret, code).valid;
}

export async function buildTotpEnrollmentPayload(email: string, issuer = 'AlRifaq-Grad-SIS') {
  const secret = generateBase32Secret(20);
  const label = encodeURIComponent(`${issuer}:${email}`);
  const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl, {
    margin: 1,
    width: 180,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  return { secret, otpauthUrl, qrDataUrl };
}

export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function normalizeBackupCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
  );
}

export function isWhatsAppCloudConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  );
}

export async function sendWhatsAppFreeOtp(
  toPhone: string,
  code: string,
  deviceApiKey?: string | null
): Promise<{
  sent: boolean;
  provider: 'whatsapp_cloud' | 'callmebot_free' | 'unconfigured';
  error?: string;
}> {
  if (!/^\+\d{8,15}$/.test(toPhone)) {
    return { sent: false, provider: 'unconfigured', error: 'INVALID_PHONE' };
  }

  const messageText = `جامعة الرفاق الأهلية | Al-Rifaq Graduate SIS\nرمز التحقق الثنائي (OTP): ${code}\nصالح لمدة 5 دقائق.`;

  // 1. Prefer CallMeBot Free WhatsApp API if a per-device or server CallMeBot key is provided
  const callmebotKey = deviceApiKey?.trim() || process.env.CALLMEBOT_API_KEY?.trim();
  if (callmebotKey && /^[A-Za-z0-9_-]{4,64}$/.test(callmebotKey)) {
    const cleanPhone = toPhone.replace(/^\+/, '');
    const params = new URLSearchParams({
      phone: cleanPhone,
      text: messageText,
      apikey: callmebotKey,
    });
    const resp = await fetch(`https://api.callmebot.com/whatsapp.php?${params.toString()}`, {
      method: 'GET',
    });
    if (resp.ok) {
      return { sent: true, provider: 'callmebot_free' };
    }
    const errText = await resp.text().catch(() => resp.statusText);
    return { sent: false, provider: 'callmebot_free', error: errText };
  }

  // 2. Fallback to Meta WhatsApp Cloud API (Free Tier) if configured on server
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (accessToken && phoneNumberId && /^[A-Za-z0-9_-]{4,40}$/.test(phoneNumberId)) {
    const cleanRecipient = toPhone.replace(/^\+/, '');
    const endpoint = `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneNumberId)}/messages`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: cleanRecipient,
        type: 'text',
        text: { body: messageText },
      }),
    });
    if (resp.ok) {
      return { sent: true, provider: 'whatsapp_cloud' };
    }
    const errText = await resp.text().catch(() => resp.statusText);
    return { sent: false, provider: 'whatsapp_cloud', error: errText };
  }

  return {
    sent: false,
    provider: 'unconfigured',
    error: 'WHATSAPP_GATEWAY_NOT_CONFIGURED',
  };
}

export async function sendSmsOtp(
  toPhone: string,
  code: string
): Promise<{
  sent: boolean;
  provider: 'textbelt_free' | 'twilio' | 'unconfigured';
  quotaRemaining?: number;
  error?: string;
}> {
  if (!/^\+\d{8,15}$/.test(toPhone)) {
    return { sent: false, provider: 'unconfigured', error: 'INVALID_PHONE' };
  }

  const message = `Al-Rifaq Graduate SIS verification code: ${code} (valid 5 minutes).`;

  // 1. Optional custom Twilio gateway only if explicitly configured
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const from = process.env.TWILIO_FROM_NUMBER?.trim();
  if (sid && token && from) {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
    const auth = Buffer.from(`${sid}:${token}`).toString('base64');
    const body = new URLSearchParams({ To: toPhone, From: from, Body: message });

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => resp.statusText);
      return { sent: false, provider: 'twilio', error: errText };
    }
    return { sent: true, provider: 'twilio' };
  }

  // 2. Default: Free Textbelt SMS API (no paid account required when using key="textbelt")
  const textbeltKey = process.env.TEXTBELT_API_KEY?.trim() || 'textbelt';
  const resp = await fetch('https://textbelt.com/text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phone: toPhone,
      message,
      key: textbeltKey,
    }),
  });

  const payload = (await resp.json().catch(() => ({}))) as {
    success?: boolean;
    quotaRemaining?: number;
    error?: string;
  };

  if (!resp.ok || !payload.success) {
    return {
      sent: false,
      provider: 'textbelt_free',
      error: payload.error || resp.statusText || 'TEXTBELT_FREE_QUOTA_OR_DELIVERY_ERROR',
    };
  }

  return {
    sent: true,
    provider: 'textbelt_free',
    quotaRemaining: payload.quotaRemaining,
  };
}
