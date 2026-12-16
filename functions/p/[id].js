// What the QR code points to: /p/<paymentId>
// Checks the payment is still open, then sends the customer to HALA's checkout
// (where Apple Pay / mada / card are offered).
const page = (title, msg) => new Response(
  `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
   <link rel="stylesheet" href="/app.css"><main class="center"><div class="card"><h1>${title}</h1><p>${msg}</p></div></main>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function onRequestGet({ params, env }) {
  const id = String(params.id || '');
  if (!/^[a-f0-9]{32}$/.test(id)) return page('Not found', 'This payment link is not valid.');
  const p = await env.DB.prepare('SELECT status, checkout_url, expires_at FROM payments WHERE id = ?').bind(id).first();
  if (!p) return page('Not found', 'This payment link is not valid.');
  if (p.status === 'paid') return page('Already paid ✓', 'This item has already been paid for. Thank you!');
  if (p.status !== 'created' || p.expires_at < Math.floor(Date.now() / 1000))
    return page('Link expired', 'Ask the seller to make a new QR code.');
  return Response.redirect(p.checkout_url, 302);
}
