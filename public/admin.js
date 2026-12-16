import { $, $$, api, toast, busy, sar, confirmBox, timeAgo, watchConnection } from '/ui.js';

let rows = [], zones = [], filter = { s: 'all', q: '', z: '' }, updatedAt = 0, meta = {}, cashFor = null;
const STATUS = { unpaid: 'Awaiting fee', pending: 'Waiting', approved: 'Confirmed', rejected: 'Rejected' };
watchConnection();

async function load(quiet) {
  try {
    const d = await api('/admin/reservations');
    rows = d.reservations; updatedAt = Date.now(); meta = d;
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
  const unpaidN = rows.filter((r) => r.status === 'unpaid').length, waitN = rows.filter((r) => r.status === 'pending').length;
  $('#kPending').textContent = unpaidN + waitN;
  $('#kPendingSub').textContent = `${unpaidN} awaiting fee, ${waitN} waiting for approval`;
  $('#kApproved').textContent = rows.filter((r) => r.status === 'approved').length;
  $('#kFree').textContent = `${Math.max(0, total - live.length)} booths still free`;
  $('#kFees').textContent = sar(meta.feeTotals.online + meta.feeTotals.cash);
  $('#kFeesSub').textContent = `${sar(meta.feeTotals.online)} online, ${sar(meta.feeTotals.cash)} cash`;
  $('#orphanNote').hidden = !meta.feeTotals.orphans;
  $('#orphanNote').textContent = meta.feeTotals.orphans ? `${meta.feeTotals.orphans} booth fee${meta.feeTotals.orphans === 1 ? ' was' : 's were'} paid after the hold ran out and the booth was released. Refund ${meta.feeTotals.orphans === 1 ? 'it' : 'them'} in HALA.` : '';
  if (document.activeElement !== $('#feeAmt')) $('#feeAmt').value = (meta.boothFee / 100).toFixed(2);
  $('#feeSwitch').checked = meta.boothFeeRequired;
  $('#feeLabel').textContent = meta.boothFeeRequired ? 'Booth fee required' : 'No booth fee';
  $('#adAmt').textContent = `${sar(meta.boothFee)} SAR`; $('#cashAmt').textContent = `${sar(meta.boothFee)} SAR`;
  $('#kMoney').textContent = sar(rows.reduce((n, r) => n + r.paid_halalas, 0));
  $('#nAll').textContent = rows.length;
  for (const s of ['pending', 'approved', 'rejected']) $('#n' + s[0].toUpperCase() + s.slice(1)).textContent = rows.filter((r) => r.status === s || (s === 'pending' && r.status === 'unpaid')).length;
  $('#updated').textContent = `Updated ${timeAgo(updatedAt)}. Refreshes every 20 seconds.`;

  const q = filter.q.toLowerCase();
  const shown = rows.filter((r) => (filter.s === 'all' || r.status === filter.s || (filter.s === 'pending' && r.status === 'unpaid')) && (!filter.z || String(r.zone) === filter.z) &&
    (!q || [r.name, r.item, r.username, String(r.booth)].some((v) => v.toLowerCase().includes(q))))
    .sort((a, b) => (['unpaid', 'pending'].includes(a.status) ? 0 : 1) - (['unpaid', 'pending'].includes(b.status) ? 0 : 1) || a.zone - b.zone || a.booth - b.booth);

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
    const pill = tr.querySelector('.pill'); pill.className = `pill ${r.status === 'unpaid' ? 'pending' : r.status}`; pill.textContent = STATUS[r.status];
    const feeLine = document.createElement('span'); feeLine.className = 'sub';
    if (r.status === 'unpaid') {
      const mins = Math.max(0, Math.round((r.hold_expires - meta.now) / 60));
      feeLine.textContent = mins ? `Held for ${mins} more min` : 'Hold ran out';
    } else if (r.fee_method === 'online') feeLine.textContent = `Fee ${sar(r.fee_halalas)} paid online`;
    else if (r.fee_method === 'cash') feeLine.textContent = `Fee ${sar(r.fee_halalas)} cash. ${r.fee_note}`;
    else if (r.fee_method === 'waived') feeLine.textContent = `No fee. ${r.fee_note}`;
    else if (r.status !== 'rejected') feeLine.textContent = 'No fee recorded';
    pill.parentNode.append(feeLine);
    const act = tr.querySelector('.act');
    const add = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = `btn sm ${cls}`; b.textContent = label; b.onclick = () => fn(b); act.append(b); };
    if (r.status === 'unpaid' || (r.status !== 'rejected' && !r.fee_method && meta.boothFeeRequired)) add('Record cash', 'ok', () => openCash(r));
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
    body: `${r.name}'s booking for ${r.item} is cancelled, booth ${r.booth} in Zone ${r.zone} becomes free again, and they're logged out. This can't be undone.`
      + (r.fee_method === 'online' ? ` They paid the ${sar(r.fee_halalas)} SAR booth fee online, so refund it in HALA.` : r.fee_method === 'cash' ? ` Give back their ${sar(r.fee_halalas)} SAR cash.` : ''),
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

/* booth fee: cash, waive, settings */
function openCash(r) {
  cashFor = r; $('#cashForm').reset(); $('#cashErr').textContent = '';
  $('#cashFor').textContent = `${r.name}, booth ${r.booth} in Zone ${r.zone}. The booth is confirmed when you save.`;
  $('#cashDlg').showModal(); $('#cashNote').focus();
}
$('#cashForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kind = document.querySelector('input[name=cashKind]:checked').value, note = $('#cashNote').value.trim();
  if (kind === 'cash' && !note) { $('#cashErr').textContent = 'Enter the receipt number or who took the cash.'; return $('#cashNote').focus(); }
  const btn = $('#cashBtn'); busy(btn, true, 'Saving…');
  try { await api(`/admin/reservations/${cashFor.id}`, { method: 'POST', body: JSON.stringify({ action: kind, note }) }); $('#cashDlg').close(); toast(`Booth ${cashFor.booth} confirmed.`); load(); }
  catch (x) { $('#cashErr').textContent = x.message; }
  finally { busy(btn, false); }
});
$('#feeSwitch').addEventListener('change', async (e) => {
  const on = e.target.checked;
  try { await api('/admin/settings', { method: 'PUT', body: JSON.stringify({ boothFeeRequired: on }) }); toast(on ? 'New bookings must pay the booth fee.' : 'New bookings no longer pay a booth fee.'); load(); }
  catch (x) { toast(x.message, 'bad'); e.target.checked = !on; }
});
$('#saveFee').onclick = async () => {
  const v = Math.round(Number($('#feeAmt').value) * 100);
  try { await api('/admin/settings', { method: 'PUT', body: JSON.stringify({ boothFee: v }) }); toast('Booth fee saved. It applies to new bookings.'); $('#feeAmt').blur(); load(); }
  catch (x) { toast(x.message, 'bad'); }
};

/* add a booking for a cash payer */
function fillBooths() {
  const z = zones.find((x) => String(x.id) === $('#ad-zone').value);
  const taken = new Set(rows.filter((r) => r.status !== 'rejected' && r.zone === z.id).map((r) => r.booth));
  const free = z.booths.map((b) => b.n).filter((n) => !taken.has(n)).sort((a, b) => a - b);
  $('#ad-booth').replaceChildren(...(free.length ? free.map((n) => new Option(`Booth ${n}`, n)) : [new Option('No free booths', '')]));
}
$('#addBookingBtn').onclick = () => {
  $('#addForm').reset(); $('#addErr').textContent = ''; $('#addForm').hidden = false; $('#addDone').hidden = true;
  $('#ad-zone').replaceChildren(...zones.filter((z) => z.booths.length).map((z) => new Option(z.name, z.id)));
  fillBooths(); $('#addDlg').showModal(); $('#ad-name').focus();
};
$('#ad-zone').addEventListener('change', fillBooths);
$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pay = document.querySelector('input[name=adPay]:checked').value;
  const body = { zone: Number($('#ad-zone').value), booth: Number($('#ad-booth').value), name: $('#ad-name').value, item: $('#ad-item').value,
    username: $('#ad-user').value.trim(), payment: pay, note: $('#ad-note').value.trim() };
  const err = $('#addErr'); err.textContent = '';
  if (!body.booth) { err.textContent = 'Choose a free booth.'; return; }
  if (body.name.trim().length < 2 || body.item.trim().length < 2) { err.textContent = 'Enter the seller\'s name and what they sell.'; return; }
  if (!/^[a-z0-9_.-]{3,32}$/i.test(body.username)) { err.textContent = 'Username: 3–32 letters, numbers, dots, dashes or underscores.'; return $('#ad-user').focus(); }
  if (pay === 'cash' && !body.note) { err.textContent = 'Enter the receipt number or who took the cash.'; return $('#ad-note').focus(); }
  const btn = $('#addBtn'); busy(btn, true, 'Adding…');
  try {
    const r = await api('/admin/bookings', { method: 'POST', body: JSON.stringify(body) });
    $('#addDoneFor').textContent = `${body.name}, booth ${body.booth} in Zone ${body.zone}, is confirmed.`;
    $('#addDoneUser').textContent = '@' + r.username; $('#addDonePw').textContent = r.tempPassword;
    $('#addForm').hidden = true; $('#addDone').hidden = false;
    load();
  } catch (x) { err.textContent = x.message; }
  finally { busy(btn, false); }
});
$('#addDlg').addEventListener('close', () => { $('#addDonePw').textContent = ''; });
$$('dialog [data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });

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
