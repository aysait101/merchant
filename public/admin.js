const $ = (s) => document.querySelector(s);
async function api(path, opts = {}) {
  const r = await fetch('/api' + path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'Error'); e.status = r.status; throw e; }
  return d;
}
function cell(text) { const td = document.createElement('td'); td.textContent = text; return td; }

async function load() {
  try {
    const { reservations } = await api('/admin/reservations');
    $('#loginView').hidden = true; $('#dashView').hidden = false;
    $('#rows').replaceChildren(...reservations.map((r) => {
      const tr = document.createElement('tr');
      tr.append(cell(r.zone), cell(r.booth), cell(r.name), cell(r.item), cell('@' + r.username), cell((r.paid_halalas / 100).toFixed(2)));
      const st = document.createElement('td'); const pill = document.createElement('span');
      pill.className = `pill ${r.status}`; pill.textContent = r.status; st.append(pill); tr.append(st);
      const act = document.createElement('td');
      for (const [a, label] of [['approve', 'Approve'], ['reject', 'Reject']]) {
        if ((a === 'approve' && r.status === 'approved') || (a === 'reject' && r.status === 'rejected')) continue;
        const b = document.createElement('button');
        b.className = 'btn small' + (a === 'reject' ? ' secondary' : ''); b.textContent = label; b.style.marginRight = '6px';
        b.onclick = async () => {
          if (a === 'reject' && !confirm(`Reject booth ${r.booth} (${r.name})? This frees the booth and logs them out.`)) return;
          await api(`/admin/reservations/${r.id}`, { method: 'POST', body: JSON.stringify({ action: a }) }); load();
        };
        act.append(b);
      }
      tr.append(act);
      return tr;
    }));
  } catch (e) { if (e.status === 401) { $('#loginView').hidden = false; $('#dashView').hidden = true; } }
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api('/admin/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); load(); }
  catch (err) { $('#loginMsg').className = 'msg err'; $('#loginMsg').textContent = err.message; }
});
load();
