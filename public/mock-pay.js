const $ = (s) => document.querySelector(s);
const pid = new URLSearchParams(location.search).get('pid') || '';
const info = await fetch('/api/public-payment/' + encodeURIComponent(pid)).then((r) => r.json());
if (info.error) { $('#what').textContent = 'Payment not found'; $('#pay').hidden = true; }
else {
  $('#what').textContent = `${info.item} · Zone ${info.zone} Booth ${info.booth}`;
  $('#amt').textContent = (info.amount_halalas / 100).toFixed(2) + ' SAR';
  if (info.status === 'paid') { $('#pay').hidden = true; $('#msg').className = 'msg ok'; $('#msg').textContent = 'Already paid ✓'; }
}
$('#pay').onclick = async () => {
  $('#pay').disabled = true;
  const r = await fetch('/api/mock/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid }) });
  const d = await r.json();
  $('#msg').className = r.ok ? 'msg ok' : 'msg err';
  $('#msg').textContent = r.ok ? 'Paid ✓ Thank you!' : d.error;
  if (r.ok) $('#pay').hidden = true; else $('#pay').disabled = false;
};
