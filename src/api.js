// Single API router for /api/*
import { ZONES } from './lib/zones.js';
import {
  now, json, randomToken, hashPassword, safeEqual, sha256, createSession, getSession,
  destroySession, rateLimit, clientIp, sameOrigin, cleanText,
} from './lib/security.js';
import { createPayment, cancelPayment, verifyWebhook, fetchPaymentStatus, sendPayout } from './lib/hala.js';
import { SCHEMES, SCHEME_NAMES, getSettings, saveSetting, feeFor, normaliseScheme, validateRates } from './lib/fees.js';
import { seal, open, cleanIban, validIban } from './lib/vault.js';

const MAX_SAR = 500;          // highest single sale allowed (change as needed)
const PAYMENT_TTL = 15 * 60;  // a QR stays valid for 15 minutes
const HOLD = 20 * 60;         // an unpaid booking holds its booth this long
const FEE_TTL = 15 * 60;      // a booth-fee checkout link is valid this long

// Free booths whose booking was never paid, once the hold has run out.
async function releaseExpiredHolds(env) {
  await env.DB.prepare(
    `DELETE FROM reservations WHERE status = 'unpaid' AND hold_expires < ?
       AND NOT EXISTS (SELECT 1 FROM booth_fees f WHERE f.reservation_id = reservations.id AND f.status = 'paid')`).bind(now()).run();
  await env.DB.prepare('DELETE FROM sessions WHERE reservation_id IS NOT NULL AND reservation_id NOT IN (SELECT id FROM reservations)').run();
  await env.DB.prepare("UPDATE booth_fees SET status = 'cancelled' WHERE status = 'created' AND reservation_id NOT IN (SELECT id FROM reservations)").run();
}

async function startFeeCheckout(env, r, origin) {
  const st = await getSettings(env);
  await env.DB.prepare("UPDATE booth_fees SET status = 'cancelled' WHERE reservation_id = ? AND status = 'created'").bind(r.id).run();
  const id = randomToken(16);
  const { providerRef, checkoutUrl } = await createPayment(env, {
    paymentId: id, amountHalalas: st.boothFee, currency: 'SAR', origin,
    description: `Little Merchant booth fee – Zone ${r.zone} Booth ${r.booth}`,
  });
  await env.DB.prepare(
    `INSERT INTO booth_fees (id, reservation_id, amount_halalas, method, status, provider_ref, checkout_url, created_at, expires_at)
     VALUES (?,?,?, 'online', 'created', ?,?,?,?)`).bind(id, r.id, st.boothFee, providerRef, checkoutUrl, now(), now() + FEE_TTL).run();
  return { checkoutUrl, amountHalalas: st.boothFee };
}

async function feeOf(env, rid) {
  return env.DB.prepare(
    "SELECT method, status, amount_halalas, paid_at, note FROM booth_fees WHERE reservation_id = ? ORDER BY (status = 'paid') DESC, created_at DESC LIMIT 1")
    .bind(rid).first();
}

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
      await releaseExpiredHolds(env);
      const rows = await env.DB.prepare(
        "SELECT zone, booth, status, item FROM reservations WHERE status IN ('unpaid','pending','approved')").all();
      const st = await getSettings(env);
      return json({
        booths: rows.results.map((r) => ({ zone: r.zone, booth: r.booth, status: r.status === 'unpaid' ? 'pending' : r.status, item: r.status === 'approved' ? r.item : null })),
        eventCodeRequired: !!env.EVENT_CODE,
        boothFee: st.boothFeeRequired ? st.boothFee : 0,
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
      if (p) return json({ ...p, kind: 'sale' });
      const f = await env.DB.prepare(
        "SELECT f.status, f.amount_halalas, 'Booth fee' AS item, r.zone, r.booth FROM booth_fees f JOIN reservations r ON r.id = f.reservation_id WHERE f.id = ? AND f.method = 'online'")
        .bind(path.split('/')[2]).first();
      return f ? json({ ...f, status: f.status === 'created' ? 'created' : f.status, kind: 'booth_fee' }) : json({ error: 'Not found' }, 404);
    }

    // ---------- student (booth owner) ----------
    const s = await getSession(request, env);
    if (path === '/me' || path.startsWith('/payments') || ['/money', '/bank', '/payouts', '/booth-fee'].includes(path)) {
      if (!s || s.kind !== 'student') return json({ error: 'Please log in' }, 401);
      const r = await env.DB.prepare('SELECT id, zone, booth, name, item, description, username, status, stc_allowed, hold_expires FROM reservations WHERE id = ?')
        .bind(s.reservation_id).first();
      if (!r) return json({ error: 'Please log in' }, 401);

      if (m === 'GET' && path === '/me') {
        const pays = await env.DB.prepare(
          'SELECT id, amount_halalas, status, created_at, paid_at, card_scheme, fee_halalas, method FROM payments WHERE reservation_id = ? ORDER BY created_at DESC LIMIT 50')
          .bind(r.id).all();
        const total = await env.DB.prepare(
          "SELECT COALESCE(SUM(amount_halalas),0) AS t, COUNT(*) AS c FROM payments WHERE reservation_id = ? AND status = 'paid'")
          .bind(r.id).first();
        const st = await getSettings(env);
        return json({ booth: r, payments: pays.results, totalHalalas: total.t, paidCount: total.c, stcEnabled: st.stcEnabled && r.stc_allowed === 1,
          fee: await feeOf(env, r.id), boothFee: st.boothFee, now: now() });
      }
      if (m === 'POST' && path === '/payments') return newPayment(request, env, r, url.origin);
      if (m === 'POST' && path === '/payments/stc') return logStc(request, env, r);
      if (m === 'POST' && path === '/booth-fee') {
        if (r.status !== 'unpaid') return json({ error: 'Your booth fee is already settled.' }, 409);
        if (r.hold_expires < now()) return json({ error: 'Your hold has run out and the booth was released. Reserve again from the map.' }, 409);
        if (!(await rateLimit(env, `fee:${r.id}`, 10, 900))) return json({ error: 'Too many attempts. Wait a few minutes.' }, 429);
        await env.DB.prepare('UPDATE reservations SET hold_expires = MAX(hold_expires, ?) WHERE id = ?').bind(now() + FEE_TTL + 120, r.id).run();
        return json(await startFeeCheckout(env, r, url.origin));
      }
      const undo = path.match(/^\/payments\/([a-f0-9]{32})\/undo$/);
      if (m === 'POST' && undo) {
        const res = await env.DB.prepare(
          "UPDATE payments SET status = 'cancelled' WHERE id = ? AND reservation_id = ? AND method = 'stc' AND status = 'paid' AND paid_at >= ?")
          .bind(undo[1], r.id, now() - 600).run();
        return res.meta.changes ? json({ ok: true }) : json({ error: 'You can only undo an STC Pay sale within 10 minutes. Ask the organisers.' }, 409);
      }
      if (m === 'GET' && path === '/money') return money(env, r);
      if (m === 'PUT' && path === '/bank') return saveBank(request, env, r, s);
      if (m === 'POST' && path === '/payouts') return requestPayout(request, env, r);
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
      if (m === 'POST' && path === '/admin/bookings') return adminBook(request, env);
      if (m === 'GET' && path === '/admin/reservations') {
        await releaseExpiredHolds(env);
        const st = await getSettings(env);
        const feeTotals = await env.DB.prepare(
          `SELECT COALESCE(SUM(CASE WHEN method='online' THEN amount_halalas END),0) AS online, COALESCE(SUM(CASE WHEN method='cash' THEN amount_halalas END),0) AS cash,
                  COUNT(CASE WHEN note LIKE 'Paid after%' THEN 1 END) AS orphans FROM booth_fees WHERE status = 'paid'`).first();
        const rows = await env.DB.prepare(
          `SELECT r.id, r.zone, r.booth, r.name, r.item, r.description, r.username, r.status, r.created_at,
             (SELECT COALESCE(SUM(amount_halalas),0) FROM payments p WHERE p.reservation_id = r.id AND p.status='paid') AS paid_halalas,
             (SELECT COUNT(*) FROM payments p WHERE p.reservation_id = r.id AND p.status='paid') AS paid_count,
             (SELECT COALESCE(SUM(amount_halalas),0) FROM payments p WHERE p.reservation_id = r.id AND p.status='paid' AND p.method='stc') AS stc_halalas,
             r.stc_allowed, r.hold_expires,
             (SELECT method FROM booth_fees f WHERE f.reservation_id = r.id AND f.status = 'paid' LIMIT 1) AS fee_method,
             (SELECT amount_halalas FROM booth_fees f WHERE f.reservation_id = r.id AND f.status = 'paid' LIMIT 1) AS fee_halalas,
             (SELECT note FROM booth_fees f WHERE f.reservation_id = r.id AND f.status = 'paid' LIMIT 1) AS fee_note
           FROM reservations r ORDER BY r.zone, r.booth`).all();
        return json({ reservations: rows.results, feeTotals, boothFee: st.boothFee, boothFeeRequired: st.boothFeeRequired, now: now() });
      }
      if (m === 'GET' && path === '/admin/analytics') return analytics(env, url.searchParams.get('range'));
      if (m === 'GET' && path === '/admin/settings') { const st = await getSettings(env); return json({ ...st, schemes: SCHEMES }); }
      if (m === 'PUT' && path === '/admin/settings') return saveSettings(request, env);
      if (m === 'GET' && path === '/admin/payouts') return adminPayouts(env);
      if (m === 'GET' && path === '/admin/payouts/export') return exportPayouts(env);
      const pv = path.match(/^\/admin\/payouts\/([a-f0-9]{32})(\/iban)?$/);
      if (pv && m === 'GET' && pv[2]) {
        if (!(await rateLimit(env, `iban:${clientIp(request)}`, 60, 3600))) return json({ error: 'Too many requests.' }, 429);
        const p = await env.DB.prepare('SELECT iban_enc FROM payouts WHERE id = ?').bind(pv[1]).first();
        return p ? json({ iban: await open(env, p.iban_enc) }) : json({ error: 'Not found' }, 404);
      }
      if (pv && m === 'POST' && !pv[2]) return processPayout(request, env, pv[1]);
      const vs = path.match(/^\/admin\/payments\/([a-f0-9]{32})\/void$/);
      if (vs && m === 'POST') {
        const res = await env.DB.prepare("UPDATE payments SET status = 'cancelled' WHERE id = ? AND method = 'stc' AND status = 'paid'").bind(vs[1]).run();
        return res.meta.changes ? json({ ok: true }) : json({ error: 'Only recorded STC Pay sales can be removed.' }, 409);
      }
      const act = path.match(/^\/admin\/reservations\/(\d+)$/);
      if (m === 'POST' && act) {
        const body = await request.json().catch(() => ({}));
        const { action } = body;
        if (action === 'reset') {
          // New temporary password, shown to the organiser once; old sessions are signed out.
          const words = randomToken(5); // 10 hex chars
          const temp = `${words.slice(0, 5)}-${words.slice(5)}`;
          const { hash, salt } = await hashPassword(temp);
          await env.DB.prepare('UPDATE reservations SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(hash, salt, Number(act[1])).run();
          await env.DB.prepare('DELETE FROM sessions WHERE reservation_id = ?').bind(Number(act[1])).run();
          return json({ ok: true, tempPassword: temp });
        }
        if (action === 'cash' || action === 'waive') {
          const st = await getSettings(env);
          const note = cleanText(body.note, 120);
          const rid = Number(act[1]);
          const cur = await env.DB.prepare('SELECT status FROM reservations WHERE id = ?').bind(rid).first();
          if (!cur || cur.status === 'rejected') return json({ error: 'Booking not found.' }, 404);
          const paid = await env.DB.prepare("SELECT 1 FROM booth_fees WHERE reservation_id = ? AND status = 'paid'").bind(rid).first();
          if (paid) return json({ error: 'This booth fee is already settled.' }, 409);
          if (action === 'cash' && !note) return json({ error: 'Enter the receipt number or who took the cash.' }, 400);
          await env.DB.prepare("UPDATE booth_fees SET status = 'cancelled' WHERE reservation_id = ? AND status = 'created'").bind(rid).run();
          await env.DB.prepare(
            `INSERT INTO booth_fees (id, reservation_id, amount_halalas, method, status, created_at, expires_at, paid_at, note) VALUES (?,?,?,?, 'paid', ?,?,?,?)`)
            .bind(randomToken(16), rid, action === 'cash' ? st.boothFee : 0, action === 'cash' ? 'cash' : 'waived', now(), now(), now(), note || 'Waived by organisers').run();
          await env.DB.prepare("UPDATE reservations SET status = 'approved', hold_expires = NULL WHERE id = ? AND status IN ('unpaid','pending')").bind(rid).run();
          return json({ ok: true });
        }
        if (action === 'stc-on' || action === 'stc-off') {
          await env.DB.prepare('UPDATE reservations SET stc_allowed = ? WHERE id = ?').bind(action === 'stc-on' ? 1 : 0, Number(act[1])).run();
          return json({ ok: true });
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

  const [outcomes, hours, zones, top, booked, prices, schemes] = await Promise.all([
    q(`SELECT CASE WHEN status='created' AND expires_at < ? THEN 'expired' ELSE status END AS s, COUNT(*) AS n, COALESCE(SUM(amount_halalas),0) AS h
       FROM payments WHERE created_at >= ? AND method != 'stc' GROUP BY s`, t, since),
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
    q(`SELECT CASE WHEN method = 'stc' THEN 'stc' ELSE COALESCE(card_scheme,'visa') END AS scheme, COUNT(*) AS n, SUM(amount_halalas) AS h, COALESCE(SUM(fee_halalas),0) AS fee
       FROM payments WHERE status='paid' AND paid_at >= ? GROUP BY scheme ORDER BY h DESC`, since),
  ]);

  const occupancy = ZONES.map((z) => {
    const get = (s) => booked.find((b) => b.zone === z.id && b.status === s)?.n || 0;
    return { zone: z.id, name: z.name, total: z.booths.length, approved: get('approved'), pending: get('pending') };
  });
  return json({ range: since ? 'today' : 'all', generatedAt: t, outcomes, hours, zones, top, occupancy, prices, schemes, schemeNames: SCHEME_NAMES });
}

// ---------------- money: balances, bank details, transfers ----------------
async function checkPassword(env, rid, password) {
  const r = await env.DB.prepare('SELECT pass_hash, pass_salt FROM reservations WHERE id = ?').bind(rid).first();
  const { hash } = await hashPassword(String(password || ''), r.pass_salt);
  return safeEqual(hash, r.pass_hash);
}

async function balance(env, rid) {
  const p = await env.DB.prepare(
    "SELECT COALESCE(SUM(amount_halalas),0) AS gross, COALESCE(SUM(fee_halalas),0) AS fee, COUNT(*) AS n FROM payments WHERE reservation_id = ? AND status = 'paid' AND method != 'stc'")
    .bind(rid).first();
  const stc = await env.DB.prepare(
    "SELECT COALESCE(SUM(amount_halalas),0) AS gross, COUNT(*) AS n FROM payments WHERE reservation_id = ? AND status = 'paid' AND method = 'stc'")
    .bind(rid).first();
  const o = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN status='sent' THEN amount_halalas END),0) AS sent,
            COALESCE(SUM(CASE WHEN status='requested' THEN amount_halalas END),0) AS requested FROM payouts WHERE reservation_id = ?`)
    .bind(rid).first();
  const net = p.gross - p.fee;
  return { gross: p.gross, fee: p.fee, sales: p.n, net, sent: o.sent, requested: o.requested, available: Math.max(0, net - o.sent - o.requested),
    stcGross: stc.gross, stcSales: stc.n };
}

async function money(env, r) {
  const st = await getSettings(env);
  const bal = await balance(env, r.id);
  const bySchemes = (await env.DB.prepare(
    `SELECT CASE WHEN method = 'stc' THEN 'stc' ELSE COALESCE(card_scheme,'visa') END AS scheme, COUNT(*) AS n, SUM(amount_halalas) AS gross, COALESCE(SUM(fee_halalas),0) AS fee
     FROM payments WHERE reservation_id = ? AND status = 'paid' GROUP BY scheme ORDER BY gross DESC`).bind(r.id).all()).results;
  const bank = await env.DB.prepare('SELECT holder_name, iban_last4, updated_at FROM bank_accounts WHERE reservation_id = ?').bind(r.id).first();
  const payouts = (await env.DB.prepare(
    'SELECT id, amount_halalas, status, iban_last4, requested_at, processed_at, reference, note FROM payouts WHERE reservation_id = ? ORDER BY requested_at DESC LIMIT 20')
    .bind(r.id).all()).results;
  return json({ balance: bal, bySchemes, schemes: SCHEME_NAMES, rates: st.rates, transfersOpen: st.transfersOpen, minPayout: st.minPayout,
    bank, payouts, bankEnabled: !!env.IBAN_KEY });
}

async function saveBank(request, env, r, session) {
  if (!(await rateLimit(env, `bank:${r.id}`, 6, 3600))) return json({ error: 'Too many changes. Try again in an hour.' }, 429);
  const b = await request.json().catch(() => ({}));
  if (!(await checkPassword(env, r.id, b.password))) return json({ error: 'Your password is wrong.', field: 'password' }, 403);
  const holder = cleanText(b.holder, 70);
  const iban = cleanIban(b.iban);
  if (holder.length < 3) return json({ error: 'Enter the account holder\'s full name, as the bank has it.', field: 'holder' }, 400);
  if (!validIban(iban)) return json({ error: 'That isn\'t a valid Saudi IBAN. It starts with SA and has 24 characters.', field: 'iban' }, 400);
  if (b.confirm !== true) return json({ error: 'Confirm whose account this is.', field: 'confirm' }, 400);
  const open_ = await env.DB.prepare("SELECT 1 FROM payouts WHERE reservation_id = ? AND status = 'requested'").bind(r.id).first();
  if (open_) return json({ error: 'You have a transfer waiting. You can change your bank details after it is sent.' }, 409);
  const sealed = await seal(env, iban);
  await env.DB.prepare(
    `INSERT INTO bank_accounts (reservation_id, holder_name, iban_enc, iban_last4, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT(reservation_id) DO UPDATE SET holder_name = excluded.holder_name, iban_enc = excluded.iban_enc, iban_last4 = excluded.iban_last4, updated_at = excluded.updated_at`)
    .bind(r.id, holder, sealed, iban.slice(-4), now()).run();
  // Sign out every other device after a change of bank details.
  await env.DB.prepare('DELETE FROM sessions WHERE reservation_id = ? AND token_hash != ?').bind(r.id, session.token_hash).run();
  return json({ ok: true, holder_name: holder, iban_last4: iban.slice(-4) });
}

async function requestPayout(request, env, r) {
  if (!(await rateLimit(env, `payout:${r.id}`, 6, 3600))) return json({ error: 'Too many attempts. Try again later.' }, 429);
  const b = await request.json().catch(() => ({}));
  if (!(await checkPassword(env, r.id, b.password))) return json({ error: 'Your password is wrong.', field: 'password' }, 403);
  const st = await getSettings(env);
  if (!st.transfersOpen) return json({ error: 'Transfers are not open yet. The organisers will open them after the market.' }, 409);
  if (r.status !== 'approved') return json({ error: 'Your booth is not approved.' }, 403);
  const waiting = await env.DB.prepare("SELECT 1 FROM payouts WHERE reservation_id = ? AND status = 'requested'").bind(r.id).first();
  if (waiting) return json({ error: 'You already have a transfer waiting. You can request again after it is sent.' }, 409);
  const bank = await env.DB.prepare('SELECT holder_name, iban_enc, iban_last4 FROM bank_accounts WHERE reservation_id = ?').bind(r.id).first();
  if (!bank) return json({ error: 'Add your bank account first.' }, 409);
  const bal = await balance(env, r.id);
  if (bal.available < st.minPayout) return json({ error: `The smallest transfer is ${(st.minPayout / 100).toFixed(2)} SAR.` }, 409);
  const id = randomToken(16);
  try {
    await env.DB.prepare(
      `INSERT INTO payouts (id, reservation_id, amount_halalas, holder_name, iban_enc, iban_last4, status, requested_at) VALUES (?,?,?,?,?,?, 'requested', ?)`)
      .bind(id, r.id, bal.available, bank.holder_name, bank.iban_enc, bank.iban_last4, now()).run();
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return json({ error: 'You already have a transfer waiting.' }, 409);
    throw e;
  }
  return json({ ok: true, id, amount_halalas: bal.available });
}

async function saveSettings(request, env) {
  const b = await request.json().catch(() => ({}));
  try {
    if (b.rates) await saveSetting(env, 'rates', validateRates(b.rates));
  } catch (e) { return json({ error: e.message }, 400); }
  if (typeof b.transfersOpen === 'boolean') await saveSetting(env, 'transfersOpen', b.transfersOpen);
  if (typeof b.stcEnabled === 'boolean') await saveSetting(env, 'stcEnabled', b.stcEnabled);
  if (typeof b.boothFeeRequired === 'boolean') await saveSetting(env, 'boothFeeRequired', b.boothFeeRequired);
  if (b.boothFee !== undefined) {
    const v = Math.round(Number(b.boothFee));
    if (!(v >= 0 && v <= 1000000)) return json({ error: 'Booth fee must be between 0 and 10,000 SAR.' }, 400);
    await saveSetting(env, 'boothFee', v);
  }
  if (b.minPayout !== undefined) {
    const v = Math.round(Number(b.minPayout));
    if (!(v >= 100 && v <= 100000)) return json({ error: 'Smallest transfer must be between 1 and 1,000 SAR.' }, 400);
    await saveSetting(env, 'minPayout', v);
  }
  return json({ ok: true, ...(await getSettings(env)) });
}

async function adminPayouts(env) {
  const rows = (await env.DB.prepare(
    `SELECT p.id, p.amount_halalas, p.status, p.holder_name, p.iban_last4, p.requested_at, p.processed_at, p.reference, p.note,
            r.zone, r.booth, r.name, r.item, r.username
     FROM payouts p JOIN reservations r ON r.id = p.reservation_id ORDER BY (p.status = 'requested') DESC, p.requested_at DESC LIMIT 500`).all()).results;
  const owed = (await env.DB.prepare(
    `SELECT r.id, r.zone, r.booth, r.name, r.item,
        (SELECT COALESCE(SUM(amount_halalas - COALESCE(fee_halalas,0)),0) FROM payments WHERE reservation_id = r.id AND status='paid' AND method != 'stc') AS net,
        (SELECT COALESCE(SUM(amount_halalas),0) FROM payments WHERE reservation_id = r.id AND status='paid' AND method = 'stc') AS stc,
        (SELECT COALESCE(SUM(amount_halalas),0) FROM payouts WHERE reservation_id = r.id AND status IN ('sent','requested')) AS out,
        (SELECT COUNT(*) FROM bank_accounts WHERE reservation_id = r.id) AS has_bank
     FROM reservations r WHERE r.status = 'approved'`).all()).results;
  const fees = await env.DB.prepare(
    "SELECT COALESCE(SUM(CASE WHEN method != 'stc' THEN amount_halalas END),0) AS gross, COALESCE(SUM(fee_halalas),0) AS fee, COALESCE(SUM(CASE WHEN method = 'stc' THEN amount_halalas END),0) AS stc FROM payments WHERE status='paid'").first();
  const stcSales = (await env.DB.prepare(
    `SELECT p.id, p.amount_halalas, p.paid_at, r.zone, r.booth, r.name, r.item FROM payments p JOIN reservations r ON r.id = p.reservation_id
     WHERE p.method = 'stc' AND p.status = 'paid' ORDER BY p.paid_at DESC LIMIT 50`).all()).results;
  return json({ payouts: rows, owed: owed.map((o) => ({ ...o, balance: Math.max(0, o.net - o.out) })), totals: fees, stcSales, ...(await getSettings(env)), schemes: SCHEMES });
}

async function exportPayouts(env) {
  const rows = (await env.DB.prepare(
    `SELECT p.id, p.amount_halalas, p.holder_name, p.iban_enc, p.requested_at, r.zone, r.booth, r.name
     FROM payouts p JOIN reservations r ON r.id = p.reservation_id WHERE p.status = 'requested' ORDER BY p.requested_at`).all()).results;
  const out = [];
  for (const p of rows) out.push({ id: p.id, amount_halalas: p.amount_halalas, holder_name: p.holder_name, iban: await open(env, p.iban_enc),
    zone: p.zone, booth: p.booth, seller: p.name, requested_at: p.requested_at });
  return json({ payouts: out });
}

async function processPayout(request, env, id) {
  const b = await request.json().catch(() => ({}));
  const p = await env.DB.prepare('SELECT * FROM payouts WHERE id = ?').bind(id).first();
  if (!p) return json({ error: 'Not found' }, 404);
  if (p.status !== 'requested') return json({ error: 'This transfer has already been dealt with.' }, 409);
  if (b.action === 'reject') {
    const note = cleanText(b.note, 200);
    if (!note) return json({ error: 'Give the seller a reason.' }, 400);
    await env.DB.prepare("UPDATE payouts SET status = 'rejected', processed_at = ?, note = ? WHERE id = ? AND status = 'requested'").bind(now(), note, id).run();
    return json({ ok: true });
  }
  if (b.action === 'sent') {
    const reference = cleanText(b.reference, 80);
    if (!reference) return json({ error: 'Enter the transfer reference from your bank or HALA.' }, 400);
    await env.DB.prepare("UPDATE payouts SET status = 'sent', processed_at = ?, reference = ? WHERE id = ? AND status = 'requested'").bind(now(), reference, id).run();
    return json({ ok: true });
  }
  if (b.action === 'send-hala') {
    if ((env.HALA_PAYOUTS || 'manual') !== 'live') return json({ error: 'Sending through HALA is not switched on yet. Transfer by hand, then mark it as sent.' }, 409);
    const res = await sendPayout(env, { payoutId: id, amountHalalas: p.amount_halalas, holder: p.holder_name, iban: await open(env, p.iban_enc) });
    await env.DB.prepare("UPDATE payouts SET status = 'sent', processed_at = ?, reference = ? WHERE id = ? AND status = 'requested'").bind(now(), res.reference, id).run();
    return json({ ok: true, reference: res.reference });
  }
  return json({ error: 'Unknown action' }, 400);
}

// Organisers book a booth for someone who paid cash (or whose fee is waived).
async function adminBook(request, env) {
  await releaseExpiredHolds(env);
  const b = await request.json().catch(() => ({}));
  const zone = Number(b.zone), booth = Number(b.booth);
  const name = cleanText(b.name, 80), item = cleanText(b.item, 80), description = cleanText(b.description, 300);
  const username = cleanText(b.username, 32).toLowerCase(), note = cleanText(b.note, 120);
  const pay = b.payment === 'waived' ? 'waived' : 'cash';
  if (!boothExists(zone, booth)) return json({ error: 'That booth does not exist.' }, 400);
  if (!name || !item) return json({ error: 'Name and item are required.' }, 400);
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return json({ error: 'Username: 3–32 letters, numbers, . _ -' }, 400);
  if (pay === 'cash' && !note) return json({ error: 'Enter the receipt number or who took the cash.' }, 400);
  const st = await getSettings(env);
  const words = randomToken(5), temp = `${words.slice(0, 5)}-${words.slice(5)}`;
  const { hash, salt } = await hashPassword(temp);
  let rid;
  try {
    const res = await env.DB.prepare(
      `INSERT INTO reservations (zone, booth, name, item, description, username, pass_hash, pass_salt, status, created_at)
       VALUES (?,?,?,?,?,?,?,?, 'approved', ?)`).bind(zone, booth, name, item, description, username, hash, salt, now()).run();
    rid = res.meta.last_row_id;
  } catch (e) {
    const msg = String(e.message || e);
    if (msg.includes('username')) return json({ error: 'That username is taken.' }, 409);
    if (msg.includes('UNIQUE')) return json({ error: 'That booth is already booked or being paid for.' }, 409);
    throw e;
  }
  await env.DB.prepare(
    `INSERT INTO booth_fees (id, reservation_id, amount_halalas, method, status, created_at, expires_at, paid_at, note) VALUES (?,?,?,?, 'paid', ?,?,?,?)`)
    .bind(randomToken(16), rid, pay === 'cash' ? st.boothFee : 0, pay, now(), now(), now(), note || 'Waived by organisers').run();
  return json({ ok: true, tempPassword: temp, username });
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

  await releaseExpiredHolds(env);
  const st = await getSettings(env);
  const needsFee = st.boothFeeRequired && st.boothFee > 0;
  const { hash, salt } = await hashPassword(password);
  let rid;
  try {
    const res = await env.DB.prepare(
      `INSERT INTO reservations (zone, booth, name, item, description, username, pass_hash, pass_salt, status, created_at, hold_expires)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(zone, booth, name, item, description, username, hash, salt, needsFee ? 'unpaid' : 'pending', now(), needsFee ? now() + HOLD : null).run();
    rid = res.meta.last_row_id;
  } catch (e) {
    const msg = String(e.message || e);
    if (msg.includes('username')) return json({ error: 'That username is taken.' }, 409);
    if (msg.includes('UNIQUE')) return json({ error: 'Sorry, someone just reserved that booth.' }, 409);
    throw e;
  }
  if (!needsFee) return json({ ok: true, message: 'Reserved! The organisers will approve your booth soon.' });
  const fee = await startFeeCheckout(env, { id: rid, zone, booth }, new URL(request.url).origin);
  return json({ ok: true, needsPayment: true, ...fee, holdMinutes: HOLD / 60 });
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

function parseAmount(raw) {
  raw = String(raw ?? '').trim();
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(raw)) return { error: 'Enter a price like 5 or 12.50' };
  const h = Math.round(parseFloat(raw) * 100);
  if (h < 100 || h > MAX_SAR * 100) return { error: `Price must be between 1 and ${MAX_SAR} SAR.` };
  return { h };
}

// STC Pay: the customer pays the seller's (parent's) STC account directly, outside this site.
// The seller records it here after seeing the money arrive in their own STC app.
async function logStc(request, env, r) {
  if (r.status !== 'approved') return json({ error: 'Your booth must be approved first.' }, 403);
  const st = await getSettings(env);
  if (!st.stcEnabled || r.stc_allowed !== 1) return json({ error: 'STC Pay is switched off for this booth.' }, 403);
  if (!(await rateLimit(env, `stc:${r.id}`, 60, 600))) return json({ error: 'Too many sales recorded at once. Slow down a little.' }, 429);
  const b = await request.json().catch(() => ({}));
  const a = parseAmount(b.amount);
  if (a.error) return json({ error: a.error }, 400);
  const id = randomToken(16), t = now();
  await env.DB.prepare(
    `INSERT INTO payments (id, reservation_id, amount_halalas, currency, status, created_at, expires_at, paid_at, card_scheme, fee_halalas, method)
     VALUES (?,?,?, 'SAR', 'paid', ?,?,?, 'stc', 0, 'stc')`).bind(id, r.id, a.h, t, t, t).run();
  return json({ ok: true, id, amountHalalas: a.h });
}

async function newPayment(request, env, r, origin) {
  if (r.status !== 'approved') return json({ error: 'Your booth must be confirmed before you can take payments.' }, 403);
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
async function markPaid(env, paymentId, amountHalalas, eventId, fromGateway = false, scheme = null, providerFee = null) {
  if (eventId) {
    const dup = await env.DB.prepare('INSERT OR IGNORE INTO webhook_events (event_id, received_at) VALUES (?,?)')
      .bind(eventId, now()).run();
    if (!dup.meta.changes) return 'duplicate';
  }
  const p = await env.DB.prepare('SELECT amount_halalas, status FROM payments WHERE id = ?').bind(paymentId).first();
  if (!p) return markFeePaid(env, paymentId, amountHalalas, fromGateway);
  if (amountHalalas !== undefined && amountHalalas !== p.amount_halalas) return 'amount-mismatch'; // never trust a different amount
  if (p.status === 'paid') return 'already-paid';
  const card = normaliseScheme(scheme);
  const fee = Number.isInteger(providerFee) && providerFee >= 0 ? providerFee : feeFor((await getSettings(env)).rates, card, p.amount_halalas);
  const res = fromGateway
    ? await env.DB.prepare("UPDATE payments SET status = 'paid', paid_at = ?, card_scheme = ?, fee_halalas = ? WHERE id = ? AND status IN ('created','cancelled')").bind(now(), card, fee, paymentId).run()
    : await env.DB.prepare("UPDATE payments SET status = 'paid', paid_at = ?, card_scheme = ?, fee_halalas = ? WHERE id = ? AND status = 'created' AND expires_at >= ?").bind(now(), card, fee, paymentId, now()).run();
  return res.meta.changes ? 'ok' : p.status === 'cancelled' ? 'cancelled' : 'closed';
}

async function markFeePaid(env, feeId, amountHalalas, fromGateway) {
  const f = await env.DB.prepare('SELECT * FROM booth_fees WHERE id = ?').bind(feeId).first();
  if (!f) return 'unknown';
  if (f.status === 'paid') return 'already-paid';
  if (amountHalalas !== undefined && amountHalalas !== f.amount_halalas) return 'amount-mismatch';
  const res = fromGateway
    ? await env.DB.prepare("UPDATE booth_fees SET status = 'paid', paid_at = ? WHERE id = ? AND status IN ('created','cancelled')").bind(now(), feeId).run()
    : await env.DB.prepare("UPDATE booth_fees SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'created' AND expires_at >= ?").bind(now(), feeId, now()).run();
  if (!res.meta.changes) return f.status === 'cancelled' ? 'cancelled' : 'closed';
  const r = await env.DB.prepare('SELECT status FROM reservations WHERE id = ?').bind(f.reservation_id).first();
  if (!r) {
    // Paid after the hold ran out and the booth was released: flag it so organisers refund it.
    await env.DB.prepare("UPDATE booth_fees SET note = 'Paid after the hold ran out. Refund it.' WHERE id = ?").bind(feeId).run();
  } else if (r.status === 'unpaid') {
    await env.DB.prepare("UPDATE reservations SET status = 'approved', hold_expires = NULL WHERE id = ?").bind(f.reservation_id).run();
  }
  return 'ok';
}

async function webhook(request, env) {
  const ev = await verifyWebhook(env, request);
  if (!ev) return json({ error: 'Invalid signature' }, 401);
  if (ev.status === 'paid') {
    const p = await env.DB.prepare('SELECT provider_ref FROM payments WHERE id = ?').bind(ev.paymentId).first();
    const confirmed = p ? await fetchPaymentStatus(env, p.provider_ref) : null;
    if (confirmed && confirmed !== 'paid') return json({ ok: true, note: 'not confirmed by HALA' });
    await markPaid(env, ev.paymentId, ev.amountHalalas, ev.eventId, true, ev.scheme, ev.feeHalalas);
  } else {
    await env.DB.prepare("UPDATE payments SET status = 'failed' WHERE id = ? AND status = 'created'").bind(ev.paymentId).run();
    await env.DB.prepare("UPDATE booth_fees SET status = 'cancelled' WHERE id = ? AND status = 'created'").bind(ev.paymentId).run();
  }
  return json({ ok: true });
}

// Only works while HALA_MODE is "mock": lets you test the full flow without real money.
async function mockPay(request, env) {
  if ((env.HALA_MODE || 'mock') !== 'mock') return json({ error: 'Not found' }, 404);
  const { pid, scheme } = await request.json().catch(() => ({}));
  const result = await markPaid(env, String(pid || ''), undefined, null, false, scheme || 'mada');
  if (result === 'ok') return json({ ok: true });
  const msg = { cancelled: 'The seller cancelled this sale. No money was taken.', 'already-paid': 'This sale is already paid.',
    unknown: 'Payment not found.' }[result] || 'This code has expired. No money was taken.';
  return json({ error: msg, status: result }, 409);
}
