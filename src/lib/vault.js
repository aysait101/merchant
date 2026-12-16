// Encrypts bank details (IBANs) at rest with AES-256-GCM.
// The key lives only in the Cloudflare secret IBAN_KEY (32 random bytes, base64).
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function key(env) {
  if (!env.IBAN_KEY) throw new Error('Bank details are switched off: the IBAN_KEY secret is not set.');
  const raw = unb64(env.IBAN_KEY);
  if (raw.length !== 32) throw new Error('IBAN_KEY must be 32 bytes, base64 encoded.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), enc.encode(text)));
  const out = new Uint8Array(iv.length + ct.length); out.set(iv); out.set(ct, iv.length);
  return 'v1:' + b64(out);
}

export async function open(env, sealed) {
  const raw = unb64(String(sealed).replace(/^v1:/, ''));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await key(env), raw.slice(12));
  return dec.decode(pt);
}

// Saudi IBAN: "SA" + 2 check digits + 2-digit bank code + 18 account characters (24 total), ISO 13616 mod-97 check.
export function cleanIban(input) {
  return String(input || '').toUpperCase().replace(/[\s-]/g, '');
}
export function validIban(iban) {
  if (!/^SA\d{2}\d{2}[0-9A-Z]{18}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  const digits = moved.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (const ch of digits) rem = (rem * 10 + Number(ch)) % 97;
  return rem === 1;
}
export const maskIban = (last4) => `SA•• •••• •••• •••• •••• ${last4}`;
