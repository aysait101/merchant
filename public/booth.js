import { $, api, toast, busy, sar, confirmBox, watchConnection } from '/ui.js';
import { showView } from '/money.js';

let me = null, entry = '', sale = null, poll = null, countdown = null, wakeLock = null, refreshTimer = null;
const STATUS_TEXT = { created: 'Waiting', paid: 'Paid', expired: 'Expired', cancelled: 'Cancelled', failed: 'Failed' };
const UNDO_SECONDS = 600;
watchConnection();

/* ---------------- session ---------------- */
async function load() {
  try {
    me = await api('/me');
    $('#loading').hidden = true; $('#loginView').hidden = true; $('#dash').hidden = false; $('#logout').hidden = false;
    $('#sellerHead').hidden = false; $('#loginHead').hidden = true; $('#viewTabs').hidden = false;
    if (!render.done) { render.done = true; showView(location.hash === '#money' ? 'money' : 'sell'); }
    render();
  } catch (e) {
    $('#loading').hidden = true;
    if (e.status === 401) { $('#sellerHead').hidden = true; $('#loginHead').hidden = false; $('#loginView').hidden = false; $('#dash').hidden = true; $('#logout').hidden = true; $('#l-user').focus(); }
    else toast(e.message, 'bad');
  }
}
function render() {
  const b = me.booth, approved = b.status === 'approved';
  $('#boothNo').textContent = b.booth;
  $('#zoneName').textContent = `Zone ${b.zone}`;
  $('#itemName').textContent = b.item;
  $('#sellerName').textContent = `${b.name}, @${b.username}`;
  const pill = $('#statusPill');
  pill.className = `pill ${b.status}`;
  const unpaid = b.status === 'unpaid';
  pill.textContent = approved ? 'Confirmed, ready to sell' : unpaid ? 'Waiting for booth fee' : 'Waiting for approval';
  $('#pendingNote').hidden = approved;
  const note = $('#pendingNote');
  if (unpaid) {
    const mins = Math.max(0, Math.round((b.hold_expires - me.now) / 60));
    note.innerHTML = '<div><b></b><span></span><div style="margin-top:10px"><button type="button" class="btn" id="payFee"></button></div></div>';
    note.querySelector('b').textContent = mins > 0 ? `Pay your booth fee to confirm booth ${b.booth}` : 'Your hold has run out';
    note.querySelector('span').textContent = mins > 0
      ? `Your booth is held for about ${mins} more minute${mins === 1 ? '' : 's'}. Paying in cash? Go to the organisers' desk before then.`
      : 'The booth may already be free on the map again. Reserve again, or ask the organisers.';
    const pb = note.querySelector('#payFee');
    pb.textContent = `Pay ${sar(me.boothFee)} SAR now`;
    pb.hidden = mins <= 0;
    pb.onclick = async () => {
      busy(pb, true, 'Opening payment…');
      try { const r = await api('/booth-fee', { method: 'POST' }); location.href = r.checkoutUrl; }
      catch (e) { toast(e.message, 'bad'); busy(pb, false); }
    };
  } else if (!approved) {
    note.innerHTML = "<div><b>Waiting for the organisers to approve your booth</b>You can take payments as soon as it's approved. This page checks automatically.</div>";
  }
  $('#qrBtn').disabled = !approved;
  $('#stcBtn').hidden = !me.stcEnabled; $('#stcBtn').disabled = !approved;
  $('#sTotal').textContent = sar(me.totalHalalas);
  $('#sCount').textContent = me.paidCount;
  $('#sAvg').textContent = sar(me.paidCount ? Math.round(me.totalHalalas / me.paidCount) : 0);
  const list = $('#history');
  if (!me.payments.length) {
    list.innerHTML = '<li class="empty" style="display:block">No sales yet. Each QR code you make shows up here.</li>';
  } else {
    list.replaceChildren(...me.payments.slice(0, 10).map((p) => {
      const li = document.createElement('li');
      const st = p.status === 'created' && Date.now() / 1000 - p.created_at > 900 ? 'expired' : p.status;
      li.innerHTML = '<span class="t"></span><span class="a"></span><span class="st"></span>';
      li.children[0].textContent = new Date(p.created_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      li.children[1].textContent = `${sar(p.amount_halalas)} SAR`;
      const pill = document.createElement('span'); pill.className = `pill ${st}`; pill.textContent = STATUS_TEXT[st] || st;
      li.children[2].append(pill);
      if (p.method === 'stc') {
        const tag = document.createElement('span'); tag.className = 'stc-mini'; tag.textContent = 'STC'; li.children[1].append(' ', tag);
        if (p.status === 'paid' && Date.now() / 1000 - p.paid_at < UNDO_SECONDS) {
          const u = document.createElement('button'); u.type = 'button'; u.className = 'linkish'; u.textContent = 'Undo';
          u.setAttribute('aria-label', `Undo STC sale of ${sar(p.amount_halalas)} SAR`);
          u.onclick = async () => {
            if (!(await confirmBox({ title: 'Undo this STC sale?', body: `Remove the ${sar(p.amount_halalas)} SAR STC Pay sale from your records. Only do this if you recorded it by mistake.`, yes: 'Undo sale', danger: true }))) return;
            try { await api(`/payments/${p.id}/undo`, { method: 'POST' }); toast('STC sale removed.'); me = await api('/me'); render(); } catch (e) { toast(e.message, 'bad'); }
          };
          li.children[2].append(' ', u);
        }
      }
      return li;
    }));
  }
  clearTimeout(refreshTimer);
  if (!approved) refreshTimer = setTimeout(async () => { try { me = await api('/me'); render(); if (me.booth.status === 'approved') toast('Your booth is confirmed. You can start selling.'); } catch {} }, 15000);
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#loginErr'); err.textContent = '';
  const username = $('#l-user').value.trim(), password = $('#l-pass').value;
  if (!username || !password) { err.textContent = 'Enter your username and password.'; return; }
  const btn = $('#loginBtn'); busy(btn, true, 'Logging in…');
  try {
    await api('/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    $('#l-pass').value = '';
    await load();
  } catch (x) { err.textContent = x.message; $('#l-pass').select(); }
  finally { busy(btn, false); }
});
$('#revealLogin').onclick = (e) => {
  const i = $('#l-pass'), show = i.type === 'password';
  i.type = show ? 'text' : 'password'; e.target.textContent = show ? 'Hide' : 'Show'; e.target.setAttribute('aria-pressed', String(show));
};
$('#logout').onclick = async () => {
  if (sale && !(await confirmBox({ title: 'Log out during a sale?', body: 'The current QR code stays valid until it expires, but you won\'t see when it\'s paid.', yes: 'Log out' }))) return;
  await api('/logout', { method: 'POST' }).catch(() => {});
  location.reload();
};

/* ---------------- keypad ---------------- */
function showEntry() {
  $('#amountVal').textContent = entry || '0';
  $('#amountBox').classList.toggle('empty', !entry);
  $('#sellErr').textContent = '';
}
function press(k) {
  if (sale) return;
  if (k === 'back') entry = entry.slice(0, -1);
  else if (k === '.') { if (!entry.includes('.')) entry = (entry || '0') + '.'; }
  else if (/^\d$/.test(k)) {
    if (entry.includes('.') && entry.split('.')[1].length >= 2) return;
    if (!entry.includes('.') && entry.replace(/^0/, '').length >= 3) return; // max 999
    entry = entry === '0' ? k : entry + k;
  }
  showEntry();
}
$('#keys').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) press(b.dataset.k || b.textContent); });
$('#quick').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !sale) { entry = b.dataset.v; showEntry(); } });
$('#clearBtn').onclick = () => { entry = ''; showEntry(); };
document.addEventListener('keydown', (e) => {
  if ($('#dash').hidden || sale || e.target.closest('input,textarea,dialog')) return;
  if (/^[0-9.]$/.test(e.key)) press(e.key);
  else if (e.key === 'Backspace') press('back');
  else if (e.key === 'Enter') $('#qrBtn').click();
  else if (e.key === 'Escape') { entry = ''; showEntry(); }
});

/* ---------------- sale ---------------- */
$('#qrBtn').onclick = async () => {
  const v = parseFloat(entry);
  if (!entry || !(v >= 1)) { $('#sellErr').textContent = 'Enter a price of at least 1 SAR.'; return; }
  if (v > 500) { $('#sellErr').textContent = 'The most for one sale is 500 SAR. Split it into two sales.'; return; }
  const btn = $('#qrBtn'); busy(btn, true, 'Making code…');
  try {
    const p = await api('/payments', { method: 'POST', body: JSON.stringify({ amount: entry.replace(/\.$/, '') }) });
    startSale(p);
  } catch (x) { $('#sellErr').textContent = x.message; }
  finally { busy(btn, false); }
};

function startSale(p) {
  sale = { ...p, until: Date.now() + p.expiresIn * 1000 };
  const qr = qrcode(0, 'M'); qr.addData(p.payUrl); qr.make();
  $('#qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  $('#qr').classList.remove('dim');
  $('#payHeadline').textContent = 'Scan to pay';
  $('#payAmount').textContent = `${sar(p.amountHalalas)} SAR`;
  $('#payWhat').textContent = `${me.booth.item}, booth ${me.booth.booth}`;
  $('#paidBadge').hidden = true; $('#qr').hidden = false;
  $('#payHint').hidden = false; $('#payActions').hidden = false; $('#afterActions').hidden = true;
  $('#keypadView').hidden = true; $('#payView').hidden = false;
  keepAwake(true);
  tick(); clearInterval(countdown); countdown = setInterval(tick, 1000);
  clearInterval(poll); poll = setInterval(check, 2500);
}
function tick() {
  const left = Math.max(0, Math.round((sale.until - Date.now()) / 1000));
  const t = $('#timer');
  t.textContent = `Code expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  t.classList.toggle('low', left <= 60);
  if (left === 0) check();
}
async function check() {
  if (!sale) return;
  try {
    const s = await api('/payments/' + sale.id);
    if (s.status === 'paid') finish('paid');
    else if (s.status !== 'created') finish(s.status);
  } catch {}
}
function finish(status) {
  clearInterval(poll); clearInterval(countdown);
  keepAwake(false);
  $('#payActions').hidden = true; $('#afterActions').hidden = false;
  $('#timer').textContent = '';
  if (status === 'paid') {
    $('#payHeadline').textContent = 'Paid';
    $('#paidBadge').hidden = false; $('#qr').hidden = true; $('#payHint').hidden = true;
    chime(); navigator.vibrate?.([80, 60, 80]);
    toast(`Payment received: ${sar(sale.amountHalalas)} SAR`);
  } else {
    $('#payHeadline').textContent = status === 'cancelled' ? 'Sale cancelled' : status === 'expired' ? 'Code expired' : 'Payment failed';
    $('#qr').classList.add('dim');
    $('#payHint').textContent = status === 'expired' ? 'Make a new code if the customer still wants to pay.' : 'No money was taken.';
  }
  sale = { ...sale, done: true };
  $('#nextBtn').focus();
  api('/me').then((m) => { me = m; render(); }).catch(() => {});
}
$('#cancelBtn').onclick = async () => {
  if (!(await confirmBox({ title: 'Cancel this sale?', body: 'The QR code stops working straight away. Only cancel if the customer hasn\'t paid.', yes: 'Cancel sale', no: 'Keep waiting', danger: true }))) return;
  try {
    const s = await api(`/payments/${sale.id}/cancel`, { method: 'POST' });
    finish(s.status === 'paid' ? 'paid' : 'cancelled');
    if (s.status === 'paid') toast('The customer paid just before you cancelled, so the sale counts.');
  } catch (e) { toast(e.message, 'bad'); }
};
$('#nextBtn').onclick = () => {
  sale = null; entry = ''; showEntry(); exitPresent();
  $('#payView').hidden = true; $('#keypadView').hidden = false;
};

/* ---------- STC Pay ---------- */
$('#stcBtn').onclick = () => {
  const v = parseFloat(entry);
  if (!entry || !(v >= 1)) { $('#sellErr').textContent = 'Enter a price of at least 1 SAR.'; return; }
  if (v > 500) { $('#sellErr').textContent = 'The most for one sale is 500 SAR. Split it into two sales.'; return; }
  const txt = `${v.toFixed(2)} SAR`;
  $('#stcAmount').textContent = txt; $('#stcAmount2').textContent = txt; $('#stcErr').textContent = '';
  sale = { stc: true };
  $('#keypadView').hidden = true; $('#stcView').hidden = false; $('#stcDone').focus();
};
$('#stcCancel').onclick = () => { sale = null; $('#stcView').hidden = true; $('#keypadView').hidden = false; };
$('#stcDone').onclick = async () => {
  if (!(await confirmBox({ title: `Did ${$('#stcAmount').textContent} arrive in your STC app?`, body: 'Only confirm once your own STC Pay app shows the transfer.', yes: 'Yes, it arrived', no: 'Not yet' }))) return;
  const btn = $('#stcDone'); busy(btn, true, 'Saving…');
  try {
    const r = await api('/payments/stc', { method: 'POST', body: JSON.stringify({ amount: entry.replace(/\.$/, '') }) });
    chime(); navigator.vibrate?.([80, 60, 80]);
    toast(`STC Pay sale recorded: ${sar(r.amountHalalas)} SAR`);
    sale = null; entry = ''; showEntry();
    $('#stcView').hidden = true; $('#keypadView').hidden = false;
    me = await api('/me'); render();
  } catch (x) { $('#stcErr').textContent = x.message; }
  finally { busy(btn, false); }
};

/* customer-facing full screen */
$('#presentBtn').onclick = async () => {
  document.body.classList.add('present');
  try { await document.documentElement.requestFullscreen?.(); } catch {}
};
function exitPresent() { document.body.classList.remove('present'); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); }
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('present'); });

/* keep the screen on while a code is showing */
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else { await wakeLock?.release(); wakeLock = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && sale && !sale.done) { keepAwake(true); check(); } });

/* two-note chime when paid */
function chime() {
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)();
    [[880, 0], [1320, 0.12]].forEach(([f, t]) => {
      const o = a.createOscillator(), g = a.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, a.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.25, a.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + t + 0.35);
      o.connect(g).connect(a.destination); o.start(a.currentTime + t); o.stop(a.currentTime + t + 0.4);
    });
  } catch {}
}

addEventListener('beforeunload', (e) => { if (sale && !sale.done) { e.preventDefault(); e.returnValue = ''; } });
load();
