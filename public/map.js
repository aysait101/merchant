const $ = (s) => document.querySelector(s);
let zones = [], taken = new Map(), current = 1, selected = null;

async function load() {
  zones = await (await fetch('/zones.json')).json();
  await refresh();
  renderTabs();
  renderMap();
}
async function refresh() {
  const r = await fetch('/api/booths');
  const { booths } = await r.json();
  taken = new Map(booths.map((b) => [`${b.zone}-${b.booth}`, b]));
}

function renderTabs() {
  const t = $('#tabs');
  t.replaceChildren(...zones.map((z) => {
    const b = document.createElement('button');
    b.textContent = z.name;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(z.id === current));
    b.onclick = () => { current = z.id; renderTabs(); renderMap(); };
    return b;
  }));
}

function renderMap() {
  const z = zones.find((x) => x.id === current);
  const map = $('#map');
  map.replaceChildren();
  if (!z.image) {
    const p = document.createElement('div');
    p.className = 'placeholder';
    p.textContent = `${z.name} map coming soon.`;
    map.append(p);
    return;
  }
  const img = new Image();
  img.src = z.image; img.alt = `${z.name} floor plan`; img.width = z.w; img.height = z.h;
  map.append(img);
  for (const b of z.booths) {
    const t = taken.get(`${z.id}-${b.n}`);
    const state = t ? t.status : 'free';
    const el = document.createElement('button');
    el.className = `booth ${state}`;
    el.style.left = b.x + '%'; el.style.top = b.y + '%';
    el.textContent = b.n;
    el.setAttribute('aria-label', `Booth ${b.n}: ${state === 'free' ? 'free' : state === 'pending' ? 'waiting for approval' : 'taken' + (t.item ? ' – ' + t.item : '')}`);
    el.title = el.getAttribute('aria-label');
    if (state === 'free') el.onclick = () => openReserve(z, b.n);
    else el.disabled = state === 'approved';
    map.append(el);
  }
}

function openReserve(z, n) {
  selected = { zone: z.id, booth: n };
  $('#reserveTitle').textContent = `Reserve ${z.name} · Booth ${n}`;
  $('#reserveForm').reset();
  $('#reserveMsg').textContent = '';
  $('#reserve').showModal();
}
$('#cancelBtn').onclick = () => $('#reserve').close();

$('#reserveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  const msg = $('#reserveMsg'), btn = $('#submitBtn');
  btn.disabled = true; msg.className = 'msg'; msg.textContent = 'Reserving…';
  try {
    const r = await fetch('/api/reserve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fd, ...selected }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    msg.className = 'msg ok'; msg.textContent = d.message;
    await refresh(); renderMap();
    setTimeout(() => $('#reserve').close(), 1800);
  } catch (err) {
    msg.className = 'msg err'; msg.textContent = err.message || 'Could not reserve.';
    await refresh(); renderMap();
  } finally { btn.disabled = false; }
});

load();
setInterval(async () => { if (!$('#reserve').open) { await refresh(); renderMap(); } }, 20000);
