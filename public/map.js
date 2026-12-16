import { $, $$, api, toast, busy, timeAgo, confirmBox } from '/ui.js';

const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
let zones = [], taken = new Map(), current = store.get('lm.zone', 1), zoom = store.get('lm.zoom', 1);
let selected = null, codeRequired = false, updatedAt = 0, step = 1, boothFee = 0;
const LABEL = { free: 'Free', pending: 'Waiting for approval', approved: 'Taken' };

/* ---------------- data ---------------- */
async function refresh() {
  const d = await api('/booths');
  taken = new Map(d.booths.map((b) => [`${b.zone}-${b.booth}`, b]));
  codeRequired = d.eventCodeRequired;
  boothFee = d.boothFee || 0;
  feeCopy();
  updatedAt = Date.now();
}
const stateOf = (z, n) => taken.get(`${z}-${n}`)?.status || 'free';
function counts(z) {
  const c = { free: 0, pending: 0, approved: 0, total: z.booths.length };
  for (const b of z.booths) c[stateOf(z.id, b.n)]++;
  return c;
}

function feeCopy() {
  const fee = (boothFee / 100).toLocaleString('en-US', { minimumFractionDigits: boothFee % 100 ? 2 : 0 });
  $('#heroLine').textContent = boothFee
    ? `Pick a zone, then tap a white square to reserve it. Each booth costs ${fee} SAR, paid when you book.`
    : 'Pick a zone, then tap a white square to reserve it.';
  $('#step1Text').textContent = boothFee
    ? `Choose a free booth, create the login for your stall, and pay the ${fee} SAR booth fee online or in cash at the organisers' desk.`
    : 'Choose a free booth and create the username and password for your stall.';
  $('#step2Text').textContent = boothFee
    ? 'Paying the booth fee confirms your booth straight away. Your square turns purple on the map.'
    : "The organisers check each booking. Your square turns purple on the map when it's confirmed.";
  $('#step3Label').textContent = boothFee ? 'Check and pay' : 'Check';
  $('#reserveBtn').textContent = boothFee ? `Reserve and pay ${fee} SAR` : 'Reserve booth';
}

/* ---------------- zone switcher + legend ---------------- */
function renderZones() {
  $('#zones').replaceChildren(...zones.map((z) => {
    const c = counts(z);
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(z.id === current));
    b.innerHTML = '<span class="zc" aria-hidden="true"></span><span><b></b><span class="s"></span></span>';
    b.querySelector('.zc').textContent = z.image ? c.free : '–';
    b.querySelector('b').textContent = z.name;
    b.querySelector('.s').textContent = z.image ? `${c.free} of ${c.total} free` : 'Map coming soon';
    b.onclick = () => { current = z.id; store.set('lm.zone', current); renderAll(); };
    return b;
  }));
}
function renderLegend(z) {
  const c = counts(z);
  $('#legend').innerHTML = ['free', 'pending', 'approved'].map((s) =>
    `<span><i class="sq ${s}" aria-hidden="true"></i>${LABEL[s]} <b>${z.image ? c[s] : 0}</b></span>`).join('');
}

/* ---------------- map ---------------- */
function renderMap() {
  const z = zones.find((x) => x.id === current) || zones[0];
  current = z.id;
  const map = $('#map');
  map.style.setProperty('--z', zoom);
  $('#zoomLvl').textContent = Math.round(zoom * 100) + '%';
  renderLegend(z);
  map.replaceChildren();
  if (!z.image) {
    map.innerHTML = `<div class="map-empty"><h3>${z.name} isn't open for booking yet</h3><p>Its floor plan is still being finalised. Check back soon, or choose another zone.</p></div>`;
    return;
  }
  const img = new Image(z.w, z.h);
  img.src = z.image; img.alt = `${z.name} floor plan`; img.decoding = 'async';
  map.append(img);
  for (const b of z.booths) {
    const s = stateOf(z.id, b.n);
    const t = taken.get(`${z.id}-${b.n}`);
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `booth ${s}`;
    el.dataset.n = b.n;
    el.style.left = b.x + '%'; el.style.top = b.y + '%';
    el.textContent = b.n;
    const detail = s === 'approved' && t?.item ? `${LABEL[s]}: ${t.item}` : LABEL[s];
    el.setAttribute('aria-label', `Booth ${b.n}, ${detail}${s === 'free' ? '. Press to reserve.' : ''}`);
    if (s !== 'free') el.setAttribute('aria-disabled', 'true');
    el.addEventListener('mouseenter', () => showTip(el, b.n, s, t));
    el.addEventListener('focus', () => showTip(el, b.n, s, t));
    el.addEventListener('mouseleave', hideTip); el.addEventListener('blur', hideTip);
    el.addEventListener('click', () => {
      if (s === 'free') openBook(z, b.n);
      else toast(s === 'pending' ? `Booth ${b.n} is already held by someone waiting for approval.` : `Booth ${b.n} is taken.`);
    });
    map.append(el);
  }
}
function showTip(el, n, s, t) {
  hideTip();
  const tip = document.createElement('div');
  tip.className = 'tip'; tip.id = 'tip';
  const line = s === 'free' ? 'Free. Tap to reserve' : s === 'pending' ? 'Waiting for approval' : (t?.item || 'Taken');
  tip.innerHTML = `<b></b><br><span></span>`;
  tip.querySelector('b').textContent = `Booth ${n}`;
  tip.querySelector('span').textContent = line;
  tip.style.left = el.style.left; tip.style.top = el.style.top;
  $('#map').append(tip);
}
function hideTip() { $('#tip')?.remove(); }
const renderAll = () => { renderZones(); renderMap(); tickUpdated(); };
function tickUpdated() { if (updatedAt) $('#updated').textContent = `Updated ${timeAgo(updatedAt)}. Refreshes automatically.`; }

/* zoom */
function setZoom(v) { zoom = Math.min(2.5, Math.max(1, Math.round(v * 4) / 4)); store.set('lm.zoom', zoom); renderMap(); }
$('#zoomIn').onclick = () => setZoom(zoom + 0.25);
$('#zoomOut').onclick = () => setZoom(zoom - 0.25);

/* find a booth */
$('#findForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = Number($('#findInput').value.trim());
  if (!n) return toast('Type a booth number first.');
  let z = zones.find((x) => x.id === current && x.booths.some((b) => b.n === n)) || zones.find((x) => x.booths.some((b) => b.n === n));
  if (!z) return toast(`There's no booth ${n} on the maps.`, 'bad');
  if (z.id !== current) { current = z.id; store.set('lm.zone', current); renderZones(); renderMap(); }
  const el = $(`.booth[data-n="${n}"]`);
  el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
  el.classList.remove('found'); void el.offsetWidth; el.classList.add('found');
  el.focus({ preventScroll: true });
  toast(`Booth ${n} is in ${z.name}: ${LABEL[stateOf(z.id, n)].toLowerCase()}.`);
});

/* ---------------- booking dialog ---------------- */
const dlg = $('#book');
const form = { name: '', item: '', description: '', username: '', password: '', eventCode: '' };

function goStep(n) {
  step = n;
  ['step1', 'step2', 'step3'].forEach((id, i) => { $('#' + id).hidden = i + 1 !== n; });
  $('#done').hidden = n !== 4;
  $('#payNow').hidden = n !== 5;
  $('#progress').hidden = n >= 4;
  $$('#progress li').forEach((li) => {
    const s = Number(li.dataset.step);
    li.className = s < n ? 'done' : s === n ? 'now' : '';
    if (s === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
  const first = $(`#step${n} input, #step${n} textarea`);
  if (first && n < 3) setTimeout(() => first.focus(), 30);
}
function syncTicket() {
  $('#tName').textContent = form.name || 'Your name';
  $('#tItem').textContent = form.item || 'Your item';
  $('#tUser').textContent = form.username ? '@' + form.username : 'Not set yet';
}
function openBook(z, n) {
  hideTip();
  selected = { zone: z.id, booth: n };
  $('#bookTitle').textContent = `Reserve booth ${n}`;
  $('#tBooth').textContent = n; $('#tZone').textContent = z.name;
  $('#tStamp').hidden = true;
  $('#codeField').hidden = !codeRequired;
  $('#agree').checked = false; $('#h-final').textContent = '';
  syncTicket(); goStep(1);
  dlg.showModal();
}
async function closeBook() {
  if (step === 5) {
    const ok = await confirmBox({ title: 'Leave without paying?', body: 'Your booth stays held for a short time. Log in at My booth to pay, or the booth goes back on the map.', yes: 'Leave', no: 'Pay now' });
    if (!ok) return;
  } else if (step > 1 && step < 4 && (form.name || form.username)) {
    const ok = await confirmBox({ title: 'Close without reserving?', body: 'The booth stays free. What you typed is kept until you leave this page.', yes: 'Close', no: 'Keep going' });
    if (!ok) return;
  }
  dlg.close();
}
$('#closeBook').onclick = closeBook;
dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeBook(); });
$$('[data-close]', dlg).forEach((b) => { b.onclick = () => dlg.close(); });
$$('[data-back]', dlg).forEach((b) => { b.onclick = () => goStep(Number(b.dataset.back)); });

function fieldError(input, helpEl, msg, okMsg) {
  input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  helpEl.className = 'help' + (msg ? ' bad' : okMsg ? ' ok' : '');
  if (msg || okMsg) helpEl.textContent = msg || okMsg;
  if (msg) input.setAttribute('aria-describedby', helpEl.id);
  return !msg;
}
/* step 1 */
for (const [id, c, max] of [['f-item', 'c-item', 80], ['f-desc', 'c-desc', 300]]) {
  $('#' + id).addEventListener('input', (e) => { $('#' + c).textContent = `${e.target.value.length}/${max}`; });
}
$('#f-name').addEventListener('input', (e) => { form.name = e.target.value.trim(); syncTicket(); });
$('#f-item').addEventListener('input', (e) => { form.item = e.target.value.trim(); syncTicket(); });
$('#step1').addEventListener('submit', (e) => {
  e.preventDefault();
  form.description = $('#f-desc').value.trim();
  const a = fieldError($('#f-name'), $('#h-name'), form.name.length < 2 ? 'Enter your full name.' : '');
  const b = fieldError($('#f-item'), $('#h-item'), form.item.length < 2 ? 'Tell customers what you are selling.' : '');
  if (!a) return $('#f-name').focus();
  if (!b) return $('#f-item').focus();
  goStep(2);
});

/* step 2 */
let unameTimer, unameOk = false;
$('#f-user').addEventListener('input', (e) => {
  const v = e.target.value.trim().toLowerCase();
  form.username = v; syncTicket(); unameOk = false;
  clearTimeout(unameTimer);
  if (!/^[a-z0-9_.-]{3,32}$/.test(v)) {
    fieldError(e.target, $('#h-user'), v.length >= 3 ? 'Use only letters, numbers, dots, dashes or underscores.' : '');
    if (v.length < 3) { $('#h-user').className = 'help'; $('#h-user').textContent = '3–32 letters, numbers, dots, dashes or underscores.'; }
    return;
  }
  $('#h-user').className = 'help'; $('#h-user').textContent = 'Checking…';
  unameTimer = setTimeout(async () => {
    try {
      const r = await api('/username?u=' + encodeURIComponent(v));
      if (form.username !== v) return;
      unameOk = r.available;
      fieldError(e.target, $('#h-user'), r.available ? '' : 'That username is taken. Try adding your booth number.', r.available ? 'Username available' : '');
    } catch { $('#h-user').textContent = "Couldn't check right now. We'll check when you reserve."; unameOk = true; }
  }, 350);
});
function strength(p) {
  if (!p) return 0;
  let s = p.length >= 8 ? 1 : 0;
  if (p.length >= 12) s++;
  if (/[a-z]/.test(p) && /[A-Z0-9]/.test(p)) s++;
  if (/[^A-Za-z0-9]/.test(p) || p.length >= 16) s++;
  return Math.max(1, s);
}
$('#f-pass').addEventListener('input', (e) => {
  const s = strength(e.target.value);
  $('#meter').dataset.s = s;
  const h = $('#h-pass');
  h.className = 'help';
  h.textContent = !e.target.value ? 'At least 8 characters. Don\'t use a password from another account.'
    : e.target.value.length < 8 ? `${8 - e.target.value.length} more character${e.target.value.length === 7 ? '' : 's'} needed.`
    : ['', 'Okay', 'Good', 'Strong', 'Very strong'][s] + ' password.';
});
$$('.reveal').forEach((b) => {
  b.onclick = () => {
    const i = $('#' + b.dataset.for), show = i.type === 'password';
    i.type = show ? 'text' : 'password'; $('#f-pass2').type = i.type;
    b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-pressed', String(show));
  };
});
$('#step2').addEventListener('submit', (e) => {
  e.preventDefault();
  const u = $('#f-user'), p = $('#f-pass'), p2 = $('#f-pass2');
  form.password = p.value; form.eventCode = $('#f-code').value.trim();
  if (!fieldError(u, $('#h-user'), !/^[a-z0-9_.-]{3,32}$/.test(form.username) ? 'Choose a username of 3–32 letters, numbers, dots, dashes or underscores.' : (!unameOk && $('#h-user').classList.contains('bad')) ? 'That username is taken. Try another.' : '')) return u.focus();
  if (!fieldError(p, $('#h-pass'), p.value.length < 8 ? 'Use at least 8 characters.' : '')) return p.focus();
  if (!fieldError(p2, $('#h-pass2'), p2.value !== p.value ? "The two passwords don't match." : '')) return p2.focus();
  if (codeRequired && !form.eventCode) { $('#f-code').setAttribute('aria-invalid', 'true'); return $('#f-code').focus(); }
  const z = zones.find((x) => x.id === selected.zone);
  const rows = [['Booth', `${selected.booth}, ${z.name}`, 0], ['Name', form.name, 1], ['Selling', form.item, 1],
    ['Details', form.description || 'None', 1], ['Username', '@' + form.username, 2], ['Password', '•'.repeat(Math.min(form.password.length, 12)), 2],
    ...(boothFee ? [['Booth fee', `${(boothFee / 100).toFixed(2)} SAR, paid next`, 0]] : [])];
  $('#review').replaceChildren(...rows.flatMap(([k, v, s]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    const ed = document.createElement('div');
    if (s) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Edit'; b.setAttribute('aria-label', `Edit ${k.toLowerCase()}`); b.onclick = () => goStep(s); ed.append(b); }
    return [dt, dd, ed];
  }));
  goStep(3);
});

/* step 3 */
$('#step3').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#h-final'); err.textContent = '';
  if (!$('#agree').checked) { err.textContent = 'Tick the box to confirm.'; return $('#agree').focus(); }
  const btn = $('#reserveBtn');
  busy(btn, true, 'Reserving…');
  try {
    const res = await api('/reserve', { method: 'POST', body: JSON.stringify({ ...form, ...selected }) });
    $('#doneUser').textContent = '@' + form.username;
    if (res.needsPayment) {
      $('#payUser').textContent = '@' + form.username;
      $('#payFeeAmt').textContent = `${(res.amountHalalas / 100).toFixed(2)} SAR`;
      $('#payFeeBtn').textContent = `Pay ${(res.amountHalalas / 100).toFixed(2)} SAR now`;
      $('#payFeeBtn').href = res.checkoutUrl;
      $('#holdMins').textContent = res.holdMinutes;
      $('#bookTitle').textContent = `Booth ${selected.booth} is held for you`;
      goStep(5);
    } else {
      $('#tStamp').hidden = false;
      $('#bookTitle').textContent = `Booth ${selected.booth} is yours`;
      goStep(4);
    }
    for (const k of Object.keys(form)) form[k] = '';
    $$('#step1 .input, #step2 .input').forEach((i) => { i.value = ''; i.removeAttribute('aria-invalid'); });
    $('#meter').dataset.s = 0;
    await refresh(); renderZones(); renderMap();
  } catch (x) {
    err.textContent = x.message;
    if (/username/i.test(x.message)) { goStep(2); fieldError($('#f-user'), $('#h-user'), x.message); }
    if (x.status === 409 && /booth/i.test(x.message)) { await refresh(); renderAll(); }
  } finally { busy(btn, false); }
});

/* ---------------- start ---------------- */
try {
  zones = await (await fetch('/zones.json')).json();
  await refresh();
  renderAll();
} catch (e) {
  $('#map').innerHTML = '<div class="map-empty"><h3>The map didn\'t load</h3><p>Check your connection, then reload the page.</p></div>';
}
setInterval(async () => {
  if (dlg.open || document.hidden) return tickUpdated();
  try { await refresh(); renderZones(); if (!$('#tip')) renderMap(); } catch {}
  tickUpdated();
}, 20000);
setInterval(tickUpdated, 10000);
