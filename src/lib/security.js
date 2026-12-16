// Password hashing, sessions, rate limiting and small helpers.
const enc = new TextEncoder();
const ITER = 100000; // Cloudflare Workers' PBKDF2 maximum

export const now = () => Math.floor(Date.now() / 1000);

export function b64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}
export function randomToken(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function sha256(text) {
  return b64(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function hashPassword(password, saltB64) {
  const salt = saltB64
    ? Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
  return { hash: b64(bits), salt: b64(salt) };
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ---- sessions (HttpOnly cookie; only a hash of the token is stored) ----
const COOKIE = 'lm_session';
export async function createSession(env, kind, reservationId, hours = 12) {
  const token = randomToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash, kind, reservation_id, expires_at) VALUES (?,?,?,?)')
    .bind(await sha256(token), kind, reservationId ?? null, now() + hours * 3600).run();
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${hours * 3600}`;
}
export async function getSession(request, env) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp(`${COOKIE}=([a-f0-9]{64})`));
  if (!m) return null;
  const row = await env.DB.prepare('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?')
    .bind(await sha256(m[1]), now()).first();
  return row || null;
}
export async function destroySession(request, env) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp(`${COOKIE}=([a-f0-9]{64})`));
  if (m) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(m[1])).run();
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

// ---- fixed-window rate limit stored in D1 ----
export async function rateLimit(env, key, max, windowSec) {
  const t = now();
  const row = await env.DB.prepare('SELECT count, window_start FROM rate_limits WHERE key = ?').bind(key).first();
  if (!row || t - row.window_start >= windowSec) {
    await env.DB.prepare('INSERT OR REPLACE INTO rate_limits (key, count, window_start) VALUES (?,1,?)').bind(key, t).run();
    return true;
  }
  if (row.count >= max) return false;
  await env.DB.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run();
  return true;
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}
export const clientIp = (req) => req.headers.get('CF-Connecting-IP') || 'local';

// Blocks cross-site form posts to the API (CSRF) on top of SameSite cookies.
export function sameOrigin(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return true;
  const origin = request.headers.get('Origin');
  return !origin || origin === new URL(request.url).origin;
}

export function cleanText(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
