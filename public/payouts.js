import { $, $$, api, toast, busy, sar, confirmBox, watchConnection } from '/ui.js';

let d = null, current = null;
const STATUS = { requested: ['pending', 'Waiting'], sent: ['paid', 'Sent'], rejected: ['rejected', 'Not sent'] };
const KEYS = ['mada', 'visa', 'mastercard', 'amex', 'gcc'];
watchConnection();

async function load(quiet) {
  try {
    d = await api('/admin/payouts');
    $('#loading').hidden = true; $('#loginView').hidden = true; $('#dash').hidden = false; $('#logout').hidden = false; $('#orgTabs').hidden = false;
    render();
  } catch (e) {
    $('#loading').hidden = true;
    if (e.status === 401) { $('#dash').hidden = true; $('#loginView').hidden = false; $('#a-pass').focus(); }
    else if (!quiet) toast(e.message, 'bad');
  }
}

const td = (tr, text, cls) => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; tr.append(c); return c; };

function render() {
  const waiting = d.payouts.filter((p) => p.status === 'requested');
  const sent = d.payouts.filter((p) => p.status === 'sent');
  const owed = d.owed.reduce((n, o) => n + o.balance, 0);
  $('#kWaiting').textContent = sar(waiting.reduce((n, p) => n + p.amount_halalas, 0));
  $('#kWaitingN').textContent = `${waiting.length} request${waiting.length === 1 ? '' : 's'}`;
  $('#kSent').textContent = sar(sent.reduce((n, p) => n + p.amount_halalas, 0));
  $('#kOwed').textContent = sar(owed);
  const noBank = d.owed.filter((o) => o.balance > 0 && !o.has_bank).length;
  $('#kNoBank').textContent = noBank ? `${noBank} seller${noBank === 1 ? ' has' : 's have'} no bank account yet` : '';
  $('#kFees').textContent = sar(d.totals.fee);
  $('#kGross').textContent = `on ${sar(d.totals.gross)} SAR of sales`;
  $('#exportBtn').disabled = !waiting.length;

  const rows = $('#rows');
  if (!d.payouts.length) rows.innerHTML = '<tr><td colspan="5" class="empty">No transfer requests yet. Sellers can request once you turn transfers on.</td></tr>';
  else rows.replaceChildren(...d.payouts.map((p) => {
    const tr = document.createElement('tr');
    const s = td(tr, ''); s.innerHTML = '<span class="boothno"></span><b></b><span class="sub"></span>';
    s.querySelector('.boothno').textContent = p.booth; s.querySelector('b').textContent = p.name;
    s.querySelector('.sub').textContent = `Zone ${p.zone}, ${p.item}`;
    const a = td(tr, ''); a.innerHTML = '<b class="num"></b><span class="sub"></span>';
    a.querySelector('b').textContent = `${sar(p.amount_halalas)} SAR`;
    a.querySelector('.sub').textContent = new Date(p.requested_at * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const bk = td(tr, ''); bk.innerHTML = '<span></span><span class="sub"></span>';
    bk.firstChild.textContent = p.holder_name; bk.querySelector('.sub').textContent = `IBAN ending ${p.iban_last4}`;
    const st = td(tr, ''); const pill = document.createElement('span'); const [cls, label] = STATUS[p.status];
    pill.className = `pill ${cls}`; pill.textContent = label; st.append(pill);
    if (p.reference || p.note) { const sub = document.createElement('span'); sub.className = 'sub'; sub.textContent = p.reference ? `Ref ${p.reference}` : p.note; st.append(sub); }
    const act = td(tr, '', 'act');
    if (p.status === 'requested') {
      const b1 = document.createElement('button'); b1.type = 'button'; b1.className = 'btn sm'; b1.textContent = 'Mark as sent'; b1.onclick = () => openSent(p);
      const b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'btn sm danger'; b2.textContent = "Don't send"; b2.onclick = () => openRej(p);
      act.append(b1, b2);
    }
    return tr;
  }));

  const or = $('#owedRows');
  const list = d.owed.filter((o) => o.net > 0).sort((a, b) => b.balance - a.balance);
  if (!list.length) or.innerHTML = '<tr><td colspan="5" class="empty">No booth has paid sales yet.</td></tr>';
  else or.replaceChildren(...list.map((o) => {
    const tr = document.createElement('tr');
    const s = td(tr, ''); s.innerHTML = '<span class="boothno"></span><span></span>'; s.querySelector('.boothno').textContent = o.booth; s.lastChild.textContent = `${o.name}, ${o.item}`;
    td(tr, `${sar(o.net)} SAR`); td(tr, `${sar(o.out)} SAR`);
    const b = td(tr, ''); b.innerHTML = '<b class="num"></b>'; b.firstChild.textContent = `${sar(o.balance)} SAR`;
    td(tr, o.has_bank ? 'Added' : 'Not added yet');
    return tr;
  }));

  // STC Pay
  $('#stcSwitch').checked = d.stcEnabled;
  $('#stcLabel').textContent = d.stcEnabled ? 'STC Pay is on' : 'STC Pay is off';
  $('#stcTotal').textContent = d.totals.stc ? `${sar(d.totals.stc)} SAR recorded by STC Pay so far.` : '';
  const sr = $('#stcRows');
  if (!d.stcSales.length) sr.innerHTML = '<tr><td colspan="4" class="empty">No STC Pay sales recorded yet.</td></tr>';
  else sr.replaceChildren(...d.stcSales.map((x) => {
    const tr = document.createElement('tr');
    const s = td(tr, ''); s.innerHTML = '<span class="boothno"></span><span></span>'; s.querySelector('.boothno').textContent = x.booth; s.lastChild.textContent = `${x.name}, ${x.item}`;
    td(tr, `${sar(x.amount_halalas)} SAR`);
    td(tr, new Date(x.paid_at * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
    const act = td(tr, '', 'act');
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm danger'; b.textContent = 'Remove';
    b.onclick = async () => {
      if (!(await confirmBox({ title: 'Remove this STC Pay sale?', body: `${sar(x.amount_halalas)} SAR at booth ${x.booth} comes off their totals. Use this for sales recorded by mistake.`, yes: 'Remove sale', danger: true }))) return;
      try { await api(`/admin/payments/${x.id}/void`, { method: 'POST' }); toast('STC sale removed.'); load(); } catch (e) { toast(e.message, 'bad'); }
    };
    act.append(b);
    return tr;
  }));

  // settings
  $('#openSwitch').checked = d.transfersOpen;
  $('#openLabel').textContent = d.transfersOpen ? 'Sellers can request transfers' : 'Transfers are closed';
  if (document.activeElement !== $('#minPayout')) $('#minPayout').value = (d.minPayout / 100).toFixed(2);
  if (!$('#ratesForm').contains(document.activeElement)) renderRates(d.rates);
}

function renderRates(rates) {
  const money = (h) => (h == null ? '' : (h / 100).toFixed(2));
  $('#rateRows').replaceChildren(...KEYS.map((k) => {
    const r = rates[k], tr = document.createElement('tr');
    const th = document.createElement('th'); th.scope = 'row'; th.textContent = d.schemes[k]; tr.append(th);
    for (const [f, v, ph] of [['pct', r.pct, '0'], ['fixed', money(r.fixed), '0.00'], ['fixedUpTo', money(r.fixedUpTo), 'Always'], ['cap', money(r.cap), 'No max']]) {
      const c = document.createElement('td'); const i = document.createElement('input');
      i.className = 'input'; i.inputMode = 'decimal'; i.dataset.k = k; i.dataset.f = f; i.value = v ?? ''; i.placeholder = ph;
      i.setAttribute('aria-label', `${d.schemes[k]} ${({ pct: 'percent', fixed: 'fixed fee in SAR', fixedUpTo: 'fixed fee only up to, SAR', cap: 'maximum fee in SAR' })[f]}`);
      c.append(i); tr.append(c);
    }
    return tr;
  }));
  $('#vat').value = rates.vat ?? 0;
}

$('#ratesForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rates = { vat: Number($('#vat').value || 0) };
  for (const k of KEYS) rates[k] = {};
  $$('#rateRows input').forEach((i) => {
    const v = i.value.trim();
    rates[i.dataset.k][i.dataset.f] = i.dataset.f === 'pct' ? Number(v || 0) : v === '' ? null : Math.round(Number(v) * 100);
  });
  for (const k of KEYS) if (rates[k].fixed == null) rates[k].fixed = 0;
  const btn = $('#saveRates'); $('#ratesErr').textContent = ''; busy(btn, true, 'Saving…');
  try { await api('/admin/settings', { method: 'PUT', body: JSON.stringify({ rates }) }); toast('Card fees saved. They apply to new sales.'); document.activeElement.blur(); await load(); }
  catch (x) { $('#ratesErr').textContent = x.message; }
  finally { busy(btn, false); }
});

$('#openSwitch').addEventListener('change', async (e) => {
  const on = e.target.checked;
  if (on && !(await confirmBox({ title: 'Open transfers?', body: 'Sellers will be able to request their balance. Only open transfers once HALA has paid the money into your account.', yes: 'Open transfers' }))) { e.target.checked = false; return; }
  try { await api('/admin/settings', { method: 'PUT', body: JSON.stringify({ transfersOpen: on }) }); toast(on ? 'Transfers are open.' : 'Transfers are closed.'); load(); }
  catch (x) { toast(x.message, 'bad'); e.target.checked = !on; }
});
$('#stcSwitch').addEventListener('change', async (e) => {
  const on = e.target.checked;
  try { await api('/admin/settings', { method: 'PUT', body: JSON.stringify({ stcEnabled: on }) }); toast(on ? 'STC Pay is on. Sellers see the STC button.' : 'STC Pay is off.'); load(); }
  catch (x) { toast(x.message, 'bad'); e.target.checked = !on; }
});
$('#saveMin').onclick = async () => {
  const v = Math.round(Number($('#minPayout').value) * 100);
  try { await api('/admin/settings', { method: 'PUT', body: JSON.stringify({ minPayout: v }) }); toast('Saved.'); load(); } catch (x) { toast(x.message, 'bad'); }
};

/* mark as sent */
async function openSent(p) {
  current = p;
  $('#sentForm').reset(); $('#sentErr').textContent = '';
  $('#sAmt').textContent = `${sar(p.amount_halalas)} SAR`; $('#sHolder').textContent = p.holder_name; $('#sIban').textContent = 'Loading…';
  $('#sentDlg').showModal();
  try { const r = await api(`/admin/payouts/${p.id}/iban`); $('#sIban').textContent = r.iban.replace(/(.{4})/g, '$1 ').trim(); }
  catch (x) { $('#sIban').textContent = x.message; }
  $('#sRef').focus();
}
$('#copyIban').onclick = async () => {
  try { await navigator.clipboard.writeText($('#sIban').textContent.replace(/\s/g, '')); toast('IBAN copied.'); } catch { toast('Select the IBAN and copy it.'); }
};
$('#sentForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ref = $('#sRef').value.trim();
  if (!ref) { $('#sentErr').textContent = 'Enter the transfer reference.'; return $('#sRef').focus(); }
  const btn = $('#sentBtn'); busy(btn, true, 'Saving…');
  try { await api(`/admin/payouts/${current.id}`, { method: 'POST', body: JSON.stringify({ action: 'sent', reference: ref }) }); $('#sIban').textContent = ''; $('#sentDlg').close(); toast('Marked as sent.'); load(); }
  catch (x) { $('#sentErr').textContent = x.message; }
  finally { busy(btn, false); }
});
$('#sentDlg').addEventListener('close', () => { $('#sIban').textContent = ''; });

/* reject */
function openRej(p) { current = p; $('#rejForm').reset(); $('#rejErr').textContent = ''; $('#rejDlg').showModal(); $('#rNote').focus(); }
$('#rejForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const note = $('#rNote').value.trim();
  if (!note) { $('#rejErr').textContent = 'Give the seller a reason.'; return; }
  const btn = $('#rejBtn'); busy(btn, true, 'Saving…');
  try { await api(`/admin/payouts/${current.id}`, { method: 'POST', body: JSON.stringify({ action: 'reject', note }) }); $('#rejDlg').close(); toast('Transfer cancelled. The seller can request again.'); load(); }
  catch (x) { $('#rejErr').textContent = x.message; }
  finally { busy(btn, false); }
});
$$('dialog [data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });

/* CSV of waiting transfers, with full IBANs, for HALA bulk payouts or your bank */
$('#exportBtn').onclick = async () => {
  if (!(await confirmBox({ title: 'Download the transfer file?', body: 'It contains full IBANs. Upload it to HALA or your bank, then delete it from your computer.', yes: 'Download' }))) return;
  try {
    const { payouts } = await api('/admin/payouts/export');
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Beneficiary name', 'IBAN', 'Amount (SAR)', 'Reference', 'Booth', 'Seller'],
      ...payouts.map((p) => [p.holder_name, p.iban, (p.amount_halalas / 100).toFixed(2), `LM-${p.id.slice(0, 10)}`, `Zone ${p.zone} booth ${p.booth}`, p.seller])].map((l) => l.map(esc).join(','));
    const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `little-merchant-transfers-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click(); URL.revokeObjectURL(url);
  } catch (x) { toast(x.message, 'bad'); }
};

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#loginBtn'); $('#loginErr').textContent = ''; busy(btn, true, 'Logging in…');
  try { await api('/admin/login', { method: 'POST', body: JSON.stringify({ password: $('#a-pass').value }) }); $('#a-pass').value = ''; await load(); }
  catch (x) { $('#loginErr').textContent = x.message; }
  finally { busy(btn, false); }
});
$('#logout').onclick = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); location.href = '/admin.html'; };

load();
setInterval(() => { if (!document.hidden && !$('#dash').hidden && !document.querySelector('dialog[open]')) load(true); }, 20000);
