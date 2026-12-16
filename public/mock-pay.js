import { $, sar } from '/ui.js';
const pid = new URLSearchParams(location.search).get('pid') || '';
const info = await fetch('/api/public-payment/' + encodeURIComponent(pid)).then((r) => r.json()).catch(() => ({ error: 1 }));
if (info.error) {
  $('#what').textContent = 'Payment not found';
  $('#booth').textContent = 'Ask the seller for a new code.';
} else {
  $('#what').textContent = info.item;
  $('#amt').textContent = `${sar(info.amount_halalas)} SAR`;
  $('#booth').textContent = `Booth ${info.booth}, Zone ${info.zone}`;
  if (info.status === 'created') $('#pay').hidden = false;
  else done(info.status === 'paid' ? 'Already paid. Nothing more to do.' : 'This code is no longer valid. Ask the seller for a new one.', info.status === 'paid');
}
function done(text, ok) {
  $('#pay').hidden = true;
  $('#card').classList.toggle('tone-ok', ok); $('#card').classList.toggle('tone-warn', !ok);
  $('#msg').className = ok ? 'help ok' : 'help bad'; $('#msg').textContent = text;
}
$('#pay').onclick = async () => {
  $('#pay').disabled = true; $('#pay').textContent = 'Paying…';
  const r = await fetch('/api/mock/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid }) });
  const d = await r.json().catch(() => ({}));
  if (r.ok) done('Paid. Show this screen to the seller.', true);
  else { $('#pay').disabled = false; $('#pay').textContent = 'Pay (test)'; $('#msg').className = 'help bad'; $('#msg').textContent = d.error || 'Payment failed.'; }
};
