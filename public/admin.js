import { $, $$, api, toast, busy, sar, confirmBox, timeAgo, watchConnection } from '/ui.js';

let rows = [], zones = [], filter = { s: 'all', q: '', z: '' }, updatedAt = 0;
const STATUS = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected' };
watchConnection();

async function load(quiet) {
  try {
    const d = await api('/admin/reservations');
    rows = d.reservations; updatedAt = Date.now();
    $('#loading').hidden = true; $('#loginView').hidden = true; $('#dash').hidden = false; $('#logout').hidden = false; $('#orgTabs').hidden = false;
    render();
  } catch (e) {
    $('#loading').hidden = true;
    if (e.status === 401) { $('#orgTabs').hidden = true; $('#dash').hidden = true; $('#loginView').hidden = false; $('#logout').hidden = true; $('#a-pass').focus(); }
    else if (!quiet) toast(e.message, 'bad');
  }
}

function render() {
  const live = rows.filter((r) => r.status !== 'rejected');
  const total = zones.reduce((n, z) => n + z.booths.length, 0);
  $('#kPending').textContent = rows.filter((r) => r.status === 'pending').length;
  $('#kApproved').textContent = rows.filter((r) => r.status === 'approved').length;
  $('#kFree').textContent = Math.max(0, total - live.length);
  $('#kMoney').textContent = sar(rows.reduce((n, r) => n + r.paid_halalas, 0));
  $('#nAll').textContent = rows.length;
  for (const s of ['pending', 'approved', 'rejected']) $('#n' + s[0].toUpperCase() + s.slice(1)).textContent = rows.filter((r) => r.status === s).length;
  $('#updated').textContent = `Updated ${timeAgo(updatedAt)}. Refreshes every 20 seconds.`;

  const q = filter.q.toLowerCase();
  const shown = rows.filter((r) => (filter.s === 'all' || r.status === filter.s) && (!filter.z || String(r.zone) === filter.z) &&
    (!q || [r.name, r.item, r.username, String(r.booth)].some((v) => v.toLowerCase().includes(q))))
    .sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || a.zone - b.zone || a.booth - b.booth);

  const tb = $('#rows');
  if (!shown.length) {
    tb.innerHTML = `<tr><td colspan="6" class="empty">${rows.length ? 'No bookings match these filters.' : 'No bookings yet. They appear here as students reserve booths.'}</td></tr>`;
    return;
  }
  tb.replaceChildren(...shown.map((r) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><span class="boothno"></span><span class="sub"></span></td><td><span class="n"></span><span class="sub u"></span></td>
      <td><span class="i"></span><span class="sub d"></span></td><td><span class="num m"></span><span class="sub c"></span></td><td><span class="pill"></span></td><td class="act"></td>`;
    tr.querySelector('.boothno').textContent = r.booth;
    tr.querySelector('.sub').textContent = `Zone ${r.zone}`;
    tr.querySelector('.sub').style.display = 'inline';
    tr.querySelector('.n').textContent = r.name;
    tr.querySelector('.u').textContent = '@' + r.username;
    tr.querySelector('.i').textContent = r.item;
    tr.querySelector('.d').textContent = r.description || '';
    tr.querySelector('.m').textContent = `${sar(r.paid_halalas)} SAR`;
    tr.querySelector('.c').textContent = `${r.paid_count} sale${r.paid_count === 1 ? '' : 's'}${r.stc_halalas ? `, ${sar(r.stc_halalas)} by STC` : ''}`;
    const pill = tr.querySelector('.pill'); pill.className = `pill ${r.status}`; pill.textContent = STATUS[r.status];
    const act = tr.querySelector('.act');
    const add = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = `btn sm ${cls}`; b.textContent = label; b.onclick = () => fn(b); act.append(b); };
    if (r.status === 'pending') add('Approve', 'ok', (b) => act_(b, r, 'approve'));
    if (r.status !== 'rejected') add('Reset password', 'ghost', () => reset(r));
    if (r.status === 'approved') add(r.stc_allowed ? 'STC on' : 'STC off', r.stc_allowed ? 'ghost stc-toggle on' : 'ghost stc-toggle', async (b) => {
      try {
        await api(`/admin/reservations/${r.id}`, { method: 'POST', body: JSON.stringify({ action: r.stc_allowed ? 'stc-off' : 'stc-on' }) });
        toast(`STC Pay ${r.stc_allowed ? 'switched off' : 'switched on'} for booth ${r.booth}.`); load();
      } catch (e) { toast(e.message, 'bad'); }
    });
    if (r.status !== 'rejected') add('Reject', 'danger', (b) => act_(b, r, 'reject'));
    return tr;
  }));
}

async function act_(btn, r, action) {
  if (action === 'reject' && !(await confirmBox({
    title: `Reject booth ${r.booth}?`, danger: true, yes: 'Reject booking',
    body: `${r.name}'s booking for ${r.item} is cancelled, booth ${r.booth} in Zone ${r.zone} becomes free again, and they're logged out. This can't be undone.`,
  }))) return;
  busy(btn, true, action === 'approve' ? 'Approving…' : 'Rejecting…');
  try {
    await api(`/admin/reservations/${r.id}`, { method: 'POST', body: JSON.stringify({ action }) });
    toast(action === 'approve' ? `Booth ${r.booth} approved.` : `Booth ${r.booth} rejected and freed.`);
    await load();
  } catch (e) { toast(e.message, 'bad'); busy(btn, false); }
}

async function reset(r) {
  if (!(await confirmBox({ title: `Reset ${r.name}'s password?`, body: `Their old password stops working and they're logged out. You'll get a new one to give them.`, yes: 'Reset password' }))) return;
  try {
    const d = await api(`/admin/reservations/${r.id}`, { method: 'POST', body: JSON.stringify({ action: 'reset' }) });
    $('#resetFor').textContent = `For @${r.username}, booth ${r.booth} in Zone ${r.zone}.`;
    $('#tempPw').textContent = d.tempPassword;
    $('#resetDlg').showModal();
  } catch (e) { toast(e.message, 'bad'); }
}
$('#copyPw').onclick = async () => {
  try { await navigator.clipboard.writeText($('#tempPw').textContent); toast('Password copied.'); } catch { toast('Select the password and copy it.'); }
};
$('#closeReset').onclick = () => { $('#tempPw').textContent = ''; $('#resetDlg').close(); };

/* filters */
$('#search').addEventListener('input', (e) => { filter.q = e.target.value.trim(); render(); });
$('#zoneSel').addEventListener('change', (e) => { filter.z = e.target.value; render(); });
$$('#statusSeg button').forEach((b) => b.onclick = () => {
  filter.s = b.dataset.s; $$('#statusSeg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); render();
});

/* CSV */
$('#exportBtn').onclick = () => {
  const head = ['Zone', 'Booth', 'Name', 'Item', 'Details', 'Username', 'Status', 'Paid sales', 'Money taken (SAR)', 'Reserved at'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head, ...rows.map((r) => [r.zone, r.booth, r.name, r.item, r.description, r.username, STATUS[r.status], r.paid_count,
    (r.paid_halalas / 100).toFixed(2), new Date(r.created_at * 1000).toISOString()])].map((l) => l.map(esc).join(','));
  const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `little-merchant-bookings-${new Date().toISOString().slice(0, 10)}.csv` });
  a.click(); URL.revokeObjectURL(url);
};

/* login */
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#loginBtn'); $('#loginErr').textContent = '';
  busy(btn, true, 'Logging in…');
  try { await api('/admin/login', { method: 'POST', body: JSON.stringify({ password: $('#a-pass').value }) }); $('#a-pass').value = ''; await load(); }
  catch (x) { $('#loginErr').textContent = x.message; }
  finally { busy(btn, false); }
});
$('#reveal').onclick = (e) => { const i = $('#a-pass'), s = i.type === 'password'; i.type = s ? 'text' : 'password'; e.target.textContent = s ? 'Hide' : 'Show'; e.target.setAttribute('aria-pressed', String(s)); };
$('#logout').onclick = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); location.reload(); };

zones = await fetch('/zones.json').then((r) => r.json()).catch(() => []);
$('#zoneSel').append(...zones.map((z) => new Option(z.name, z.id)));
load();
setInterval(() => { if (!document.hidden && !$('#dash').hidden && !document.querySelector('dialog[open]')) load(true); }, 20000);
