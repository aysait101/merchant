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
  window.feeKind = info.kind;
  if (info.status === 'created') { $('#pay').hidden = false; $('#cards').hidden = false; }
  else done(info.status === 'paid' ? 'Already paid. Nothing more to do.' : 'This code is no longer valid. Ask the seller for a new one.', info.status === 'paid');
}
function done(text, ok) {
  $('#pay').hidden = true; $('#cards').hidden = true;
  $('#card').classList.toggle('tone-ok', ok); $('#card').classList.toggle('tone-warn', !ok);
  $('#msg').className = ok ? 'help ok' : 'help bad'; $('#msg').textContent = text;
}
$('#pay').onclick = async () => {
  $('#pay').disabled = true; $('#pay').textContent = 'Paying…';
  const r = await fetch('/api/mock/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid, scheme: document.querySelector('input[name=card]:checked')?.value }) });
  const d = await r.json().catch(() => ({}));
  if (r.ok && window.feeKind === 'booth_fee') {
    done('Paid. Your booth is confirmed.', true);
    const a = document.createElement('a'); a.className = 'btn block'; a.href = '/booth.html'; a.textContent = 'Go to my booth'; $('#card').append(a);
  } else if (r.ok) done('Paid. Show this screen to the seller.', true);
  else if (r.status === 409) done(d.error, d.status === 'already-paid');
  else { $('#pay').disabled = false; $('#pay').textContent = 'Pay (test)'; $('#msg').className = 'help bad'; $('#msg').textContent = d.error || 'Payment failed.'; }
};

// Keep the page honest if the seller cancels or the code expires while it's open.
const watch = setInterval(async () => {
  if ($('#pay').hidden) return clearInterval(watch);
  const s = await fetch('/api/public-payment/' + encodeURIComponent(pid)).then((r) => r.json()).catch(() => null);
  if (s && s.status && s.status !== 'created') { clearInterval(watch); done(s.status === 'paid' ? 'Already paid. Nothing more to do.' : s.status === 'cancelled' ? 'The seller cancelled this sale. No money was taken.' : 'This code is no longer valid. Ask the seller for a new one.', s.status === 'paid'); }
}, 3000);
