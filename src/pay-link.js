// What the QR code points to: /p/<paymentId>
// Checks the payment is still open, then sends the customer to HALA's checkout
// (where Apple Pay / mada / card are offered).
const page = (title, msg, tone = 'neutral') => new Response(
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} – Little Merchant</title>
   <link rel="stylesheet" href="/app.css"><body class="solo"><main class="solo-card tone-${tone}">
   <div class="solo-mark" aria-hidden="true"></div><h1>${title}</h1><p>${msg}</p>
   <p class="fine">Little Merchant, The Gathering J.W.A</p></main></body></html>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function onRequestGet({ params, env }) {
  const id = String(params.id || '');
  if (!/^[a-f0-9]{32}$/.test(id)) return page('Not found', 'This payment link is not valid.');
  const p = await env.DB.prepare('SELECT status, checkout_url, expires_at FROM payments WHERE id = ?').bind(id).first();
  if (!p) return page('Not found', 'This payment link is not valid.');
  if (p.status === 'paid') return page('Already paid', 'This sale has been paid. Nothing more to do.', 'ok');
  if (p.status === 'cancelled') return page('Sale cancelled', 'The seller cancelled this code. Ask them for a new one.', 'warn');
  if (p.status !== 'created' || p.expires_at < Math.floor(Date.now() / 1000))
    return page('Code expired', 'Payment codes last 15 minutes. Ask the seller to make a new one.', 'warn');
  return Response.redirect(p.checkout_url, 302);
}
