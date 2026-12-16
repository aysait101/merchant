const $ = (s) => document.querySelector(s);
const sar = (h) => (h / 100).toFixed(2) + ' SAR';
let poll = null, me = null;

async function api(path, opts = {}) {
  const r = await fetch('/api' + path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'Error'); e.status = r.status; throw e; }
  return d;
}

async function loadMe() {
  try {
    me = await api('/me');
    $('#loginView').hidden = true; $('#dashView').hidden = false; $('#logout').hidden = false;
    const b = me.booth;
    $('#boothTitle').textContent = `Zone ${b.zone} · Booth ${b.booth} — ${b.item}`;
    $('#boothSub').textContent = `${b.name} (@${b.username})`;
    $('#pendingNote').hidden = b.status === 'approved';
    $('#saleBtn').disabled = b.status !== 'approved';
    $('#total').textContent = sar(me.totalHalalas);
    $('#count').textContent = `${me.paidCount} paid sale${me.paidCount === 1 ? '' : 's'}`;
    $('#history').replaceChildren(...me.payments.map((p) => {
      const tr = document.createElement('tr');
      const st = p.status === 'created' ? 'pending' : p.status;
      [new Date(p.created_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), sar(p.amount_halalas)]
        .forEach((t) => { const td = document.createElement('td'); td.textContent = t; tr.append(td); });
      const td = document.createElement('td'); const pill = document.createElement('span');
      pill.className = `pill ${p.status}`; pill.textContent = st; td.append(pill); tr.append(td);
      return tr;
    }));
  } catch (e) {
    if (e.status === 401) { $('#loginView').hidden = false; $('#dashView').hidden = true; $('#logout').hidden = true; }
  }
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#loginMsg'); msg.className = 'msg'; msg.textContent = 'Logging in…';
  try {
    await api('/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
    e.target.reset(); msg.textContent = '';
    loadMe();
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
});

$('#logout').onclick = async (e) => { e.preventDefault(); await api('/logout', { method: 'POST' }); location.reload(); };

$('#saleForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#saleMsg'); msg.className = 'msg'; msg.textContent = '';
  $('#saleBtn').disabled = true;
  try {
    const p = await api('/payments', { method: 'POST', body: JSON.stringify({ amount: $('#amount').value }) });
    showQr(p);
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
  finally { $('#saleBtn').disabled = false; }
});

function showQr(p) {
  const qr = qrcode(0, 'M');
  qr.addData(p.payUrl); qr.make();
  $('#qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  $('#saleForm').hidden = true; $('#qrBox').hidden = false;
  const st = $('#payStatus');
  st.className = 'status'; st.textContent = `Waiting for ${sar(p.amountHalalas)}…`;
  clearInterval(poll);
  poll = setInterval(async () => {
    try {
      const s = await api('/payments/' + p.id);
      if (s.status === 'paid') {
        st.className = 'status paid'; st.textContent = `Paid ✓ ${sar(s.amount_halalas)}`;
        $('#qr').style.opacity = .2; clearInterval(poll); loadMe();
      } else if (s.status !== 'created') {
        st.className = 'status'; st.textContent = s.status === 'expired' ? 'Code expired — make a new one' : 'Payment failed';
        $('#qr').style.opacity = .2; clearInterval(poll); loadMe();
      }
    } catch { /* keep polling */ }
  }, 2500);
}

$('#newSale').onclick = () => {
  clearInterval(poll);
  $('#qr').style.opacity = 1; $('#qrBox').hidden = true; $('#saleForm').hidden = false;
  $('#amount').value = ''; $('#amount').focus();
};

loadMe();
