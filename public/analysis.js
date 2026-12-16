import { $, $$, api, toast, busy, sar, timeAgo, watchConnection } from '/ui.js';

let range = location.hash === '#all' ? 'all' : 'today', data = null, updatedAt = 0;
const OUT = [['paid', 'Paid'], ['created', 'Still waiting'], ['cancelled', 'Cancelled'], ['expired', 'Expired'], ['failed', 'Failed']];
const BANDS = ['Under 5', '5 to 10', '10 to 20', '20 to 50', '50+'];
watchConnection();

async function load(quiet) {
  try {
    data = await api('/admin/analytics?range=' + range);
    updatedAt = Date.now();
    $('#loading').hidden = true; $('#loginView').hidden = true; $('#dash').hidden = false;
    $('#logout').hidden = false; $('#orgTabs').hidden = false; $('#rangeSeg').hidden = false;
    render();
  } catch (e) {
    $('#loading').hidden = true;
    if (e.status === 401) { $('#dash').hidden = true; $('#loginView').hidden = false; $('#a-pass').focus(); }
    else if (!quiet) toast(e.message, 'bad');
  }
}

function render() {
  const out = Object.fromEntries(data.outcomes.map((o) => [o.s, o]));
  const paid = out.paid || { n: 0, h: 0 };
  const made = data.outcomes.reduce((n, o) => n + o.n, 0);
  const settled = made - (out.created?.n || 0);
  $('#kMoney').textContent = sar(paid.h);
  $('#kMoneySub').textContent = range === 'today' ? 'Today so far' : 'Since booking opened';
  $('#kCount').textContent = paid.n;
  $('#kAvg').textContent = sar(paid.n ? Math.round(paid.h / paid.n) : 0);
  $('#kRate').textContent = settled ? Math.round((paid.n / settled) * 100) + '%' : '–';
  $('#updated').textContent = `${range === 'today' ? 'Today' : 'All time'}. Updated ${timeAgo(updatedAt)}, refreshes every 30 seconds.`;

  // money by hour: fill the gaps so empty hours show as empty
  const hrs = data.hours;
  let lo = 8, hi = 20;
  if (hrs.length) { lo = Math.min(lo, ...hrs.map((h) => h.hour)); hi = Math.max(hi, ...hrs.map((h) => h.hour)); }
  const hourRows = [];
  for (let h = lo; h <= hi; h++) {
    const r = hrs.find((x) => x.hour === h) || { n: 0, h: 0 };
    hourRows.push({ label: `${String(h).padStart(2, '0')}`, value: r.h / 100, tip: [`${pad(h)}:00–${pad(h + 1)}:00`, `${sar(r.h)} SAR`, `${r.n} sale${r.n === 1 ? '' : 's'}`] });
  }
  columns($('#hourChart'), hourRows, { empty: paid.n ? '' : 'No paid sales yet in this period.', unit: 'SAR' });
  table($('#hourTable'), ['Hour', 'Money (SAR)', 'Sales'], hourRows.map((r, i) => [r.tip[0], sar(r.value * 100), (hrs.find((x) => x.hour === lo + i)?.n) || 0]));

  // outcomes
  const maxO = Math.max(1, ...OUT.map(([k]) => out[k]?.n || 0));
  $('#outcomes').innerHTML = made ? '' : '<li class="an-empty" style="display:block">No QR codes made yet.</li>';
  if (made) for (const [k, label] of OUT) {
    const n = out[k]?.n || 0;
    $('#outcomes').append(hbar(label, [[n / maxO, '']], `${n}`, `${Math.round((n / made) * 100)}%`));
  }

  // card types
  const cb = $('#cardBars'); cb.replaceChildren();
  const maxC = Math.max(1, ...data.schemes.map((c) => c.h));
  if (!data.schemes.length) cb.innerHTML = '<li class="an-empty" style="display:block">No paid sales yet in this period.</li>';
  for (const c of data.schemes) {
    cb.append(hbar(data.schemeNames[c.scheme] || c.scheme, [[c.h / maxC, '']], `${sar(c.h)} SAR`,
      `${c.n} sale${c.n === 1 ? '' : 's'}, ${sar(c.fee)} SAR fees`));
  }

  // money by zone
  const maxZ = Math.max(1, ...data.zones.map((z) => z.h));
  const zb = $('#zoneBars'); zb.replaceChildren();
  const zoneNames = data.occupancy;
  for (const z of zoneNames) {
    const r = data.zones.find((x) => x.zone === z.zone) || { n: 0, h: 0 };
    zb.append(hbar(z.name, [[r.h / maxZ, '']], sar(r.h), `${r.n} sale${r.n === 1 ? '' : 's'}`));
  }

  // occupancy (stacked: approved + waiting, rest is the free track)
  const ob = $('#occBars'); ob.replaceChildren();
  for (const z of data.occupancy) {
    if (!z.total) { ob.append(hbar(z.name, [], 'No map yet', '')); continue; }
    ob.append(hbar(z.name, [[z.approved / z.total, 'approved'], [z.pending / z.total, 'pending']],
      `${z.approved + z.pending} of ${z.total}`, `${z.total - z.approved - z.pending} free`,
      `${z.name}: ${z.approved} approved, ${z.pending} waiting, ${z.total - z.approved - z.pending} free`));
  }

  // top booths
  const tl = $('#topList'); tl.replaceChildren();
  if (!data.top.length) tl.innerHTML = '<li class="an-empty" style="display:block">Top sellers appear here after the first paid sale.</li>';
  data.top.forEach((t) => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="boothno"></span><span class="who"><b></b><span></span></span><span class="badge"></span>';
    li.querySelector('.boothno').textContent = t.booth;
    li.querySelector('.boothno').title = `Booth ${t.booth}, Zone ${t.zone}`;
    li.querySelector('b').textContent = t.item;
    li.querySelector('.who span').textContent = `${t.name}, Zone ${t.zone}, ${t.n} sale${t.n === 1 ? '' : 's'}`;
    li.querySelector('.badge').textContent = `${sar(t.h)}`;
    li.querySelector('.badge').setAttribute('aria-label', `${sar(t.h)} SAR`);
    tl.append(li);
  });

  // sale sizes
  const pr = BANDS.map((label, i) => {
    const n = data.prices.find((p) => p.band === i)?.n || 0;
    return { label, value: n, tip: [`${label} SAR`, `${n} sale${n === 1 ? '' : 's'}`] };
  });
  columns($('#priceChart'), pr, { empty: paid.n ? '' : 'No paid sales yet in this period.', integer: true });
  table($('#priceTable'), ['Price (SAR)', 'Sales'], pr.map((r) => [r.label, r.value]));
}
const pad = (h) => String(h % 24).padStart(2, '0');

/* ---------- horizontal bar row ---------- */
function hbar(label, parts, value, sub, aria) {
  const li = document.createElement('li');
  li.innerHTML = '<span class="lab"></span><span class="trk" role="img"></span><span class="v"><span></span><small></small></span>';
  li.querySelector('.lab').textContent = label;
  const trk = li.querySelector('.trk');
  trk.setAttribute('aria-label', aria || `${label}: ${value}${sub ? ', ' + sub : ''}`);
  for (const [f, cls] of parts) {
    if (f <= 0) continue;
    const s = document.createElement('span'); s.className = `fill ${cls}`; s.style.width = `${Math.max(f * 100, 1.5)}%`;
    trk.append(s);
  }
  li.querySelector('.v span').textContent = value;
  li.querySelector('.v small').textContent = sub;
  return li;
}

/* ---------- column chart (SVG) with hover and keyboard tooltips ---------- */
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function columns(el, rows, { empty, integer, unit } = {}) {
  el.replaceChildren();
  if (empty) { el.innerHTML = `<div class="an-empty">${empty}</div>`; return; }
  const W = Math.max(300, Math.round(el.clientWidth || 640)), H = W < 480 ? 220 : 240, L = 40, B = 26, T = 12, R = 6;
  let max = niceMax(Math.max(...rows.map((r) => r.value)));
  if (integer) max = Math.max(4, Math.ceil(max / 4) * 4);
  const iw = W - L - R, ih = H - T - B, step = iw / rows.length, bw = Math.min(42, step * 0.62);
  const y = (v) => T + ih - (v / max) * ih;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${el.closest('section').querySelector('h2').textContent}. Use Tab to step through the bars.`);
  let html = '';
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i, yy = y(v);
    html += `<line class="${i ? 'grid' : 'base'}" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/>`;
    html += `<text class="axis" x="${L - 8}" y="${yy + 4}" text-anchor="end">${integer ? Math.round(v) : v >= 1000 ? (v / 1000) + 'k' : +v.toFixed(1)}</text>`;
  }
  rows.forEach((r, i) => {
    const cx = L + step * i + step / 2, h = Math.max(0, (r.value / max) * ih), x = cx - bw / 2, top = T + ih - h;
    const rad = Math.min(4, h, bw / 2);
    const d = h > 0 ? `M${x},${T + ih}V${top + rad}Q${x},${top} ${x + rad},${top}H${x + bw - rad}Q${x + bw},${top} ${x + bw},${top + rad}V${T + ih}Z` : '';
    html += `<g class="col" tabindex="0" data-i="${i}" aria-label="${r.tip.join(', ')}">
      <rect class="bar hit" x="${L + step * i}" y="${T}" width="${step}" height="${ih}"/>
      ${d ? `<path class="bar" d="${d}"/>` : ''}
      ${step >= 28 || i % 2 === 0 ? `<text class="axis" x="${cx}" y="${H - 8}" text-anchor="middle">${r.label}</text>` : ''}</g>`;
  });
  svg.innerHTML = html;
  el.append(svg);
  const tip = document.createElement('div'); tip.className = 'ctip'; tip.hidden = true; el.append(tip);
  const show = (g) => {
    const r = rows[g.dataset.i], i = Number(g.dataset.i);
    tip.innerHTML = `<b></b><br><span></span>`;
    tip.querySelector('b').textContent = r.tip[1];
    tip.querySelector('span').textContent = [r.tip[0], ...r.tip.slice(2)].join(', ');
    const cx = L + step * i + step / 2, top = Math.min(y(r.value), T + ih - 4);
    tip.style.left = `${(cx / W) * 100}%`; tip.style.top = `${(top / H) * 100}%`; tip.hidden = false;
  };
  $$('g.col', svg).forEach((g) => {
    g.addEventListener('mouseenter', () => show(g)); g.addEventListener('focus', () => show(g));
    g.addEventListener('mouseleave', () => { tip.hidden = true; }); g.addEventListener('blur', () => { tip.hidden = true; });
  });
}

function table(el, head, rows) {
  const t = document.createElement('table');
  t.innerHTML = '<thead><tr></tr></thead><tbody></tbody>';
  head.forEach((h) => { const th = document.createElement('th'); th.textContent = h; th.scope = 'col'; t.querySelector('tr').append(th); });
  rows.forEach((r) => { const tr = document.createElement('tr'); r.forEach((c) => { const td = document.createElement('td'); td.textContent = c; tr.append(td); }); t.tBodies[0].append(tr); });
  el.replaceChildren(t);
}

/* range toggle */
function syncRange() { $$('#rangeSeg a').forEach((a) => a.setAttribute('aria-current', a.dataset.r === range ? 'page' : 'false')); }
$$('#rangeSeg a').forEach((a) => a.addEventListener('click', (e) => {
  e.preventDefault(); range = a.dataset.r; history.replaceState(null, '', '#' + range); syncRange(); load();
}));
syncRange();

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#loginBtn'); $('#loginErr').textContent = '';
  busy(btn, true, 'Logging in…');
  try { await api('/admin/login', { method: 'POST', body: JSON.stringify({ password: $('#a-pass').value }) }); $('#a-pass').value = ''; await load(); }
  catch (x) { $('#loginErr').textContent = x.message; }
  finally { busy(btn, false); }
});
$('#logout').onclick = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); location.href = '/admin.html'; };

let rz;
addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (data && !$('#dash').hidden) render(); }, 200); });
load();
setInterval(() => { if (!document.hidden && !$('#dash').hidden) load(true); }, 30000);
