// Landing page after HALA's checkout. The seller's screen is the source of truth
// (it only turns green after the signed webhook arrives), never this page.
if (new URLSearchParams(location.search).get('cancelled')) {
  const card = document.getElementById('card');
  card.className = 'solo-card tone-warn';
  document.getElementById('title').textContent = 'Payment cancelled';
  document.getElementById('body').textContent = 'No money was taken. Scan the seller\'s code again to try once more.';
}

// After a booth-fee payment, send the seller back to their booth instead.
const pid = new URLSearchParams(location.search).get('pid');
if (pid && !new URLSearchParams(location.search).get('cancelled')) {
  fetch('/api/public-payment/' + encodeURIComponent(pid)).then((r) => r.json()).then((info) => {
    if (info.kind !== 'booth_fee') return;
    document.getElementById('title').textContent = 'Booth fee paid';
    document.getElementById('body').textContent = `Booth ${info.booth} in Zone ${info.zone} is confirmed once the payment arrives, usually within a minute.`;
    const a = document.createElement('a'); a.className = 'btn block'; a.href = '/booth.html'; a.textContent = 'Go to my booth';
    document.getElementById('card').append(a);
  }).catch(() => {});
}
