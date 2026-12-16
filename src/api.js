// Single API router for /api/*
import { ZONES } from './lib/zones.js';
import {
  now, json, randomToken, hashPassword, safeEqual, sha256, createSession, getSession,
  destroySession, rateLimit, clientIp, sameOrigin, cleanText,
} from './lib/security.js';
import { createPayment, cancelPayment, verifyWebhook, fetchPaymentStatus } from './lib/hala.js';

const MAX_SAR = 500;          // highest single sale allowed (change as needed)
const PAYMENT_TTL = 15 * 60;  // a QR stays valid for 15 minutes

const boothExists = (z, b) => ZONES.some((zone) => zone.id === z && zone.booths.some((x) => x.n === b));

export async function onRequest(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '');
  const m = request.method;

  if (!sameOrigin(request) && path !== '/hala/webhook') return json({ error: 'Bad origin' }, 403);

  try {
    // ---------- public ----------
    if (m === 'GET' && path === '/booths') {
      const rows = await env.DB.prepare(
        "SELECT zone, booth, status, item FROM reservations WHERE status IN ('pending','approved')").all();
      return json({
        booths: rows.results.map((r) => ({ ...r, item: r.status === 'approved' ? r.item : null })),
        eventCodeRequired: !!env.EVENT_CODE,
      });
    }

    if (m === 'GET' && path === '/username') {
      if (!(await rateLimit(env, `uname:${clientIp(request)}`, 60, 600))) return json({ error: 'Slow down a little.' }, 429);
      const u = cleanText(url.searchParams.get('u'), 32).toLowerCase();
      if (!/^[a-z0-9_.-]{3,32}$/.test(u)) return json({ valid: false, available: false });
      const row = await env.DB.prepare("SELECT 1 FROM reservations WHERE username = ? AND status != 'rejected'").bind(u).first();
      return json({ valid: true, available: !row });
    }
    if (m === 'POST' && path === '/reserve') return reserve(request, env);
    if (m === 'POST' && path === '/login') return login(request, env);
    if (m === 'POST' && path === '/logout') return json({ ok: true }, 200, { 'Set-Cookie': await destroySession(request, env) });

    // ---------- payment webhook (server to server) ----------
    if (m === 'POST' && path === '/hala/webhook') return webhook(request, env);
    if (m === 'POST' && path === '/mock/pay') return mockPay(request, env);
    if (m === 'GET' && path.startsWith('/public-payment/')) {
      const p = await env.DB.prepare(
        'SELECT p.status, p.amount_halalas, r.item, r.zone, r.booth FROM payments p JOIN reservations r ON r.id = p.reservation_id WHERE p.id = ?')
        .bind(path.split('/')[2]).first();
      return p ? json(p) : json({ error: 'Not found' }, 404);
    }

    // ---------- student (booth owner) ----------
    const s = await getSession(request, env);
    if (path === '/me' || path.startsWith('/payments')) {
      if (!s || s.kind !== 'student') return json({ error: 'Please log in' }, 401);
      const r = await env.DB.prepare('SELECT id, zone, booth, name, item, description, username, status FROM reservations WHERE id = ?')
        .bind(s.reservation_id).first();
      if (!r) return json({ error: 'Please log in' }, 401);

      if (m === 'GET' && path === '/me') {
        const pays = await env.DB.prepare(
          'SELECT id, amount_halalas, status, created_at, paid_at FROM payments WHERE reservation_id = ? ORDER BY created_at DESC LIMIT 50')
          .bind(r.id).all();
        const total = await env.DB.prepare(
          "SELECT COALESCE(SUM(amount_halalas),0) AS t, COUNT(*) AS c FROM payments WHERE reservation_id = ? AND status = 'paid'")
          .bind(r.id).first();
        return json({ booth: r, payments: pays.results, totalHalalas: total.t, paidCount: total.c });
      }
      if (m === 'POST' && path === '/payments') return newPayment(request, env, r, url.origin);
      const cancel = path.match(/^\/payments\/([a-f0-9]{32})\/cancel$/);
      if (m === 'POST' && cancel) {
        const p = await env.DB.prepare('SELECT status, provider_ref FROM payments WHERE id = ? AND reservation_id = ?').bind(cancel[1], r.id).first();
        if (!p) return json({ error: 'Not found' }, 404);
        if (p.status === 'created') {
          await env.DB.prepare("UPDATE payments SET status = 'cancelled' WHERE id = ? AND status = 'created'").bind(cancel[1]).run();
          await cancelPayment(env, p.provider_ref).catch((e) => console.error('HALA cancel failed', e));
        }
        const now_ = await env.DB.prepare('SELECT status FROM payments WHERE id = ?').bind(cancel[1]).first();
        return json({ ok: true, status: now_.status });
      }
      if (m === 'GET' && path.startsWith('/payments/')) {
        const id = path.split('/')[2];
        const p = await env.DB.prepare('SELECT id, amount_halalas, status, expires_at, paid_at FROM payments WHERE id = ? AND reservation_id = ?')
          .bind(id, r.id).first();
        if (!p) return json({ error: 'Not found' }, 404);
        if (p.status === 'created' && p.expires_at < now()) p.status = 'expired';
        return json(p);
      }
    }

    // ---------- admin ----------
    if (m === 'POST' && path === '/admin/login') return adminLogin(request, env);
    if (path.startsWith('/admin/')) {
      if (!s || s.kind !== 'admin') return json({ error: 'Admin login required' }, 401);
      if (m === 'GET' && path === '/admin/reservations') {
        const rows = await env.DB.prepare(
          `SELECT r.id, r.zone, r.booth, r.name, r.item, r.description, r.username, r.status, r.created_at,
             (SELECT COALESCE(SUM(amount_halalas),0) FROM payments p WHERE p.reservation_id = r.id AND p.status='paid') AS paid_halalas,
             (SELECT COUNT(*) FROM payments p WHERE p.reservation_id = r.id AND p.status='paid') AS paid_count
           FROM reservations r ORDER BY r.zone, r.booth`).all();
        return json({ reservations: rows.results });
      }
      if (m === 'GET' && path === '/admin/analytics') return analytics(env, url.searchParams.get('range'));
      const act = path.match(/^\/admin\/reservations\/(\d+)$/);
      if (m === 'POST' && act) {
        const { action } = await request.json();
        if (action === 'reset') {
          // New temporary password, shown to the organiser once; old sessions are signed out.
          const words = randomToken(5); // 10 hex chars
          const temp = `${words.slice(0, 5)}-${words.slice(5)}`;
          const { hash, salt } = await hashPassword(temp);
          await env.DB.prepare('UPDATE reservations SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(hash, salt, Number(act[1])).run();
          await env.DB.prepare('DELETE FROM sessions WHERE reservation_id = ?').bind(Number(act[1])).run();
          return json({ ok: true, tempPassword: temp });
        }
        if (!['approve', 'reject'].includes(action)) return json({ error: 'Unknown action' }, 400);
        await env.DB.prepare('UPDATE reservations SET status = ? WHERE id = ?')
          .bind(action === 'approve' ? 'approved' : 'rejected', Number(act[1])).run();
        if (action === 'reject') await env.DB.prepare('DELETE FROM sessions WHERE reservation_id = ?').bind(Number(act[1])).run();
        return json({ ok: true });
      }
    }

    return json({ error: 'Not found' }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}

// Organiser analysis. Times are grouped in Riyadh time (UTC+3, no daylight saving).
const TZ = 3 * 3600;
async function analytics(env, range) {
  const t = now();
  const since = range === 'today' ? Math.floor((t + TZ) / 86400) * 86400 - TZ : 0;
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then((r) => r.results);

  const [outcomes, hours, zones, top, booked, prices] = await Promise.all([
    q(`SELECT CASE WHEN status='created' AND expires_at < ? THEN 'expired' ELSE status END AS s, COUNT(*) AS n, COALESCE(SUM(amount_halalas),0) AS h
       FROM payments WHERE created_at >= ? GROUP BY s`, t, since),
    q(`SELECT CAST(((paid_at + ?) % 86400) / 3600 AS INTEGER) AS hour, COUNT(*) AS n, SUM(amount_halalas) AS h
       FROM payments WHERE status='paid' AND paid_at >= ? GROUP BY hour ORDER BY hour`, TZ, since),
    q(`SELECT r.zone, COUNT(p.id) AS n, COALESCE(SUM(p.amount_halalas),0) AS h
       FROM payments p JOIN reservations r ON r.id = p.reservation_id
       WHERE p.status='paid' AND p.paid_at >= ? GROUP BY r.zone ORDER BY r.zone`, since),
    q(`SELECT r.zone, r.booth, r.name, r.item, COUNT(p.id) AS n, SUM(p.amount_halalas) AS h
       FROM payments p JOIN reservations r ON r.id = p.reservation_id
       WHERE p.status='paid' AND p.paid_at >= ? GROUP BY r.id ORDER BY h DESC LIMIT 10`, since),
    q(`SELECT zone, status, COUNT(*) AS n FROM reservations WHERE status IN ('pending','approved') GROUP BY zone, status`),
    q(`SELECT CASE WHEN amount_halalas < 500 THEN 0 WHEN amount_halalas < 1000 THEN 1 WHEN amount_halalas < 2000 THEN 2
              WHEN amount_halalas < 5000 THEN 3 ELSE 4 END AS band, COUNT(*) AS n
       FROM payments WHERE status='paid' AND paid_at >= ? GROUP BY band ORDER BY band`, since),
  ]);

  const occupancy = ZONES.map((z) => {
    const get = (s) => booked.find((b) => b.zone === z.id && b.status === s)?.n || 0;
    return { zone: z.id, name: z.name, total: z.booths.length, approved: get('approved'), pending: get('pending') };
  });
  return json({ range: since ? 'today' : 'all', generatedAt: t, outcomes, hours, zones, top, occupancy, prices });
}

async function reserve(request, env) {
  if (!(await rateLimit(env, `reserve:${clientIp(request)}`, 5, 3600)))
    return json({ error: 'Too many attempts. Try again later.' }, 429);
  const b = await request.json().catch(() => ({}));
  const zone = Number(b.zone), booth = Number(b.booth);
  const name = cleanText(b.name, 80), item = cleanText(b.item, 80), description = cleanText(b.description, 300);
  const username = cleanText(b.username, 32).toLowerCase(), password = typeof b.password === 'string' ? b.password : '';

  if (env.EVENT_CODE && !safeEqual(cleanText(b.eventCode, 64), env.EVENT_CODE))
    return json({ error: 'Wrong event code. Ask the organisers for it.' }, 403);
  if (!boothExists(zone, booth)) return json({ error: 'That booth does not exist.' }, 400);
  if (!name || !item) return json({ error: 'Name and item are required.' }, 400);
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return json({ error: 'Username: 3–32 letters, numbers, . _ -' }, 400);
  if (password.length < 8 || password.length > 128) return json({ error: 'Password must be at least 8 characters.' }, 400);

  const { hash, salt } = await hashPassword(password);
  try {
    await env.DB.prepare(
      `INSERT INTO reservations (zone, booth, name, item, description, username, pass_hash, pass_salt, status, created_at)
       VALUES (?,?,?,?,?,?,?,?, 'pending', ?)`)
      .bind(zone, booth, name, item, description, username, hash, salt, now()).run();
  } catch (e) {
    const msg = String(e.message || e);
    if (msg.includes('username')) return json({ error: 'That username is taken.' }, 409);
    if (msg.includes('UNIQUE')) return json({ error: 'Sorry, someone just reserved that booth.' }, 409);
    throw e;
  }
  return json({ ok: true, message: 'Reserved! The organisers will approve your booth soon.' });
}

async function login(request, env) {
  const b = await request.json().catch(() => ({}));
  const username = cleanText(b.username, 32).toLowerCase();
  if (!(await rateLimit(env, `login:${clientIp(request)}`, 10, 900)) || !(await rateLimit(env, `login-user:${username}`, 8, 900)))
    return json({ error: 'Too many attempts. Wait 15 minutes.' }, 429);
  const r = await env.DB.prepare("SELECT id, pass_hash, pass_salt, status FROM reservations WHERE username = ? AND status != 'rejected'")
    .bind(username).first();
  // Hash even when the user is unknown so timing doesn't reveal valid usernames.
  const { hash } = await hashPassword(String(b.password || ''), r ? r.pass_salt : 'AAAAAAAAAAAAAAAAAAAAAA==');
  if (!r || !safeEqual(hash, r.pass_hash)) return json({ error: 'Wrong username or password.' }, 401);
  return json({ ok: true }, 200, { 'Set-Cookie': await createSession(env, 'student', r.id) });
}

async function adminLogin(request, env) {
  if (!(await rateLimit(env, `admin:${clientIp(request)}`, 5, 900))) return json({ error: 'Too many attempts.' }, 429);
  const b = await request.json().catch(() => ({}));
  if (!env.ADMIN_PASSWORD) return json({ error: 'ADMIN_PASSWORD secret is not set.' }, 500);
  const ok = safeEqual(await sha256(String(b.password || '')), await sha256(env.ADMIN_PASSWORD));
  if (!ok) return json({ error: 'Wrong password.' }, 401);
  return json({ ok: true }, 200, { 'Set-Cookie': await createSession(env, 'admin', null, 8) });
}

async function newPayment(request, env, r, origin) {
  if (r.status !== 'approved') return json({ error: 'Your booth must be approved before you can take payments.' }, 403);
  if (!(await rateLimit(env, `pay:${r.id}`, 30, 600))) return json({ error: 'Too many payment requests. Slow down a little.' }, 429);
  const b = await request.json().catch(() => ({}));
  // Accept "12" or "12.50" only. Convert to integer halalas on the server.
  const raw = String(b.amount ?? '').trim();
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(raw)) return json({ error: 'Enter a price like 5 or 12.50' }, 400);
  const halalas = Math.round(parseFloat(raw) * 100);
  if (halalas < 100 || halalas > MAX_SAR * 100) return json({ error: `Price must be between 1 and ${MAX_SAR} SAR.` }, 400);

  const id = randomToken(16);
  const { providerRef, checkoutUrl } = await createPayment(env, {
    paymentId: id, amountHalalas: halalas, currency: 'SAR', origin,
    description: `Little Merchant – Zone ${r.zone} Booth ${r.booth} – ${r.item}`,
  });
  await env.DB.prepare(
    `INSERT INTO payments (id, reservation_id, amount_halalas, currency, status, provider_ref, checkout_url, created_at, expires_at)
     VALUES (?,?,?, 'SAR', 'created', ?,?,?,?)`)
    .bind(id, r.id, halalas, providerRef, checkoutUrl, now(), now() + PAYMENT_TTL).run();
  return json({ id, amountHalalas: halalas, payUrl: `${origin}/p/${id}`, expiresIn: PAYMENT_TTL });
}

// fromGateway: true only for a signed, HALA-confirmed webhook. Real money has moved then,
// so a late payment on a cancelled code is still recorded (and shows in the seller's history)
// rather than hidden. Everything else may only pay a code that is still open.
async function markPaid(env, paymentId, amountHalalas, eventId, fromGateway = false) {
  if (eventId) {
    const dup = await env.DB.prepare('INSERT OR IGNORE INTO webhook_events (event_id, received_at) VALUES (?,?)')
      .bind(eventId, now()).run();
    if (!dup.meta.changes) return 'duplicate';
  }
  const p = await env.DB.prepare('SELECT amount_halalas, status FROM payments WHERE id = ?').bind(paymentId).first();
  if (!p) return 'unknown';
  if (amountHalalas !== undefined && amountHalalas !== p.amount_halalas) return 'amount-mismatch'; // never trust a different amount
  if (p.status === 'paid') return 'already-paid';
  const res = fromGateway
    ? await env.DB.prepare("UPDATE payments SET status = 'paid', paid_at = ? WHERE id = ? AND status IN ('created','cancelled')").bind(now(), paymentId).run()
    : await env.DB.prepare("UPDATE payments SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'created' AND expires_at >= ?").bind(now(), paymentId, now()).run();
  return res.meta.changes ? 'ok' : p.status === 'cancelled' ? 'cancelled' : 'closed';
}

async function webhook(request, env) {
  const ev = await verifyWebhook(env, request);
  if (!ev) return json({ error: 'Invalid signature' }, 401);
  if (ev.status === 'paid') {
    const p = await env.DB.prepare('SELECT provider_ref FROM payments WHERE id = ?').bind(ev.paymentId).first();
    const confirmed = p ? await fetchPaymentStatus(env, p.provider_ref) : null;
    if (confirmed && confirmed !== 'paid') return json({ ok: true, note: 'not confirmed by HALA' });
    await markPaid(env, ev.paymentId, ev.amountHalalas, ev.eventId, true);
  } else {
    await env.DB.prepare("UPDATE payments SET status = 'failed' WHERE id = ? AND status = 'created'").bind(ev.paymentId).run();
  }
  return json({ ok: true });
}

// Only works while HALA_MODE is "mock": lets you test the full flow without real money.
async function mockPay(request, env) {
  if ((env.HALA_MODE || 'mock') !== 'mock') return json({ error: 'Not found' }, 404);
  const { pid } = await request.json().catch(() => ({}));
  const result = await markPaid(env, String(pid || ''), undefined, null);
  if (result === 'ok') return json({ ok: true });
  const msg = { cancelled: 'The seller cancelled this sale. No money was taken.', 'already-paid': 'This sale is already paid.',
    unknown: 'Payment not found.' }[result] || 'This code has expired. No money was taken.';
  return json({ error: msg, status: result }, 409);
}
