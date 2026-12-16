// ============================================================================
//  HALA PAYMENT GATEWAY ADAPTER — PLACEHOLDER
// ----------------------------------------------------------------------------
//  Everything HALA-specific lives in this file. The rest of the app only calls
//  createPayment(), verifyWebhook() and (optionally) fetchPaymentStatus().
//
//  To go live, get from HALA (merchant dashboard / your account manager):
//    1. API base URL (sandbox + production)          -> env HALA_API_BASE
//    2. API key / secret for server-side calls        -> secret HALA_API_KEY
//    3. Webhook signing secret                        -> secret HALA_WEBHOOK_SECRET
//    4. The "create payment link / checkout session" endpoint and its fields
//    5. Webhook payload format + signature header name and algorithm
//    6. Confirmation that Apple Pay is enabled on the hosted checkout for
//       your merchant account (HALA handles Apple Pay domain verification
//       when you use their hosted page).
//  Then replace the three TODO blocks below and set HALA_MODE = "live".
//
//  While HALA_MODE = "mock" (default), a built-in fake checkout page is used so
//  the whole flow (QR -> pay -> booth sees "paid") can be tested end to end.
// ============================================================================

import { safeEqual } from './security.js';

export async function createPayment(env, { paymentId, amountHalalas, currency, description, origin }) {
  if ((env.HALA_MODE || 'mock') === 'mock') {
    return { providerRef: `mock_${paymentId}`, checkoutUrl: `${origin}/mock-pay.html?pid=${paymentId}` };
  }

  // TODO(HALA): replace with HALA's real "create checkout / payment link" call.
  const res = await fetch(`${env.HALA_API_BASE}/REPLACE_WITH_CREATE_PAYMENT_PATH`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.HALA_API_KEY}`, // TODO(HALA): confirm auth scheme
    },
    body: JSON.stringify({
      // TODO(HALA): rename fields to HALA's API names
      amount: amountHalalas,              // confirm: halalas or SAR decimal?
      currency,
      merchant_reference: paymentId,      // we match webhooks back using this
      description,
      success_url: `${origin}/paid.html?pid=${paymentId}`,
      cancel_url: `${origin}/paid.html?pid=${paymentId}&cancelled=1`,
      callback_url: `${origin}/api/hala/webhook`,
      payment_methods: ['applepay', 'mada', 'card'], // TODO(HALA): confirm
    }),
  });
  if (!res.ok) throw new Error(`HALA create payment failed: ${res.status}`);
  const data = await res.json();
  return {
    providerRef: data.id,                 // TODO(HALA): field name
    checkoutUrl: data.checkout_url,       // TODO(HALA): field name
  };
}

// Returns { eventId, paymentId, status: 'paid'|'failed', amountHalalas } or null if invalid.
export async function verifyWebhook(env, request) {
  const raw = await request.text();

  // TODO(HALA): use HALA's real signature header and algorithm.
  const sig = request.headers.get('X-Hala-Signature') || '';
  if (!env.HALA_WEBHOOK_SECRET) return null;
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(env.HALA_WEBHOOK_SECRET || ''),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (!env.HALA_WEBHOOK_SECRET || !safeEqual(sig, expected)) return null;

  const body = JSON.parse(raw);
  // TODO(HALA): map HALA's payload fields
  return {
    eventId: String(body.event_id ?? body.id),
    paymentId: String(body.merchant_reference),
    status: body.status === 'paid' || body.status === 'captured' ? 'paid' : 'failed',
    amountHalalas: Number(body.amount),
    // TODO(HALA): the card network used (mada / visa / mastercard / amex / gcc). For Apple Pay,
    // HALA should still report the card behind it. Used to work out the seller's fee.
    scheme: body.card_scheme ?? body.scheme ?? body.payment_method ?? null,
    // TODO(HALA): if HALA's webhook includes the exact fee it charged, map it here (in halalas)
    // and it will be used instead of the site's own calculation.
    feeHalalas: body.fee != null ? Number(body.fee) : null,
  };
}

// Called when a seller presses "Cancel sale", so the customer can no longer pay on
// HALA's checkout page if they still have it open.
export async function cancelPayment(env, providerRef) {
  if ((env.HALA_MODE || 'mock') === 'mock' || !providerRef) return;
  // TODO(HALA): call HALA's "cancel / void / expire checkout session" endpoint for providerRef.
  // If HALA has no such endpoint, a payment that still arrives is recorded as paid by the
  // webhook (real money moved) and shows in the seller's sales list.
}

// Sends a seller's transfer through HALA's payouts (IBAN transfer / mass payouts) API.
// Only used when HALA_PAYOUTS = "live". Until then organisers transfer by hand (or upload the
// CSV from the Payouts page to HALA's bulk payouts) and mark each transfer as sent.
export async function sendPayout(env, { payoutId, amountHalalas, holder, iban }) {
  // TODO(HALA): replace with HALA's payout / IBAN transfer endpoint and field names.
  const res = await fetch(`${env.HALA_API_BASE}/REPLACE_WITH_PAYOUT_PATH`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.HALA_API_KEY}`, 'Idempotency-Key': payoutId },
    body: JSON.stringify({ amount: amountHalalas, currency: 'SAR', beneficiary_name: holder, iban, reference: payoutId }),
  });
  if (!res.ok) throw new Error(`HALA payout failed: ${res.status}`);
  const data = await res.json();
  return { reference: String(data.id ?? data.reference ?? payoutId) }; // TODO(HALA): field name
}

// Optional extra safety: ask HALA directly before trusting a webhook.
export async function fetchPaymentStatus(env, providerRef) {
  if ((env.HALA_MODE || 'mock') === 'mock') return null;
  // TODO(HALA): GET payment by id; return 'paid' | 'failed' | 'pending'
  return null;
}
