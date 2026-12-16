// Seller "Money" tab: earnings after card fees, bank account and transfer requests.
import { $, api, toast, busy, sar } from '/ui.js';

let moneyData = null;
const STATUS = { requested: ['pending', 'Waiting to be sent'], sent: ['paid', 'Sent'], rejected: ['rejected', 'Not sent'] };

export function rateText(r) {
  if (!r) return '';
  let t = `${r.pct}%`;
  if (r.fixed) t += ` + ${sar(r.fixed)} SAR${r.fixedUpTo != null ? ` on sales up to ${sar(r.fixedUpTo)} SAR` : ''}`;
  if (r.cap != null) t += `, max ${sar(r.cap)} SAR`;
  return t;
}

export function showView(v) {
  $('#sellView').hidden = v !== 'sell';
  $('#moneyView').hidden = v !== 'money';
  document.querySelectorAll('#viewTabs a').forEach((a) => a.setAttribute('aria-current', a.dataset.v === v ? 'page' : 'false'));
  if (v === 'money') loadMoney();
}
document.querySelectorAll('#viewTabs a').forEach((a) => a.addEventListener('click', (e) => {
  e.preventDefault(); history.replaceState(null, '', '#' + a.dataset.v); showView(a.dataset.v);
}));

async function loadMoney() {
  try { moneyData = await api('/money'); renderMoney(); } catch (e) { toast(e.message, 'bad'); }
}

function cell(tr, text, cls) { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.append(td); return td; }

function renderMoney() {
  const d = moneyData, b = d.balance;
  $('#mAvail').textContent = sar(b.available);
  $('#mGross').textContent = sar(b.gross);
  $('#mCount').textContent = `${b.sales} paid sale${b.sales === 1 ? '' : 's'}`;
  $('#mFee').textContent = sar(b.fee);
  $('#mSent').textContent = sar(b.sent);
  $('#mReq').textContent = b.requested ? `${sar(b.requested)} SAR waiting to be sent` : '';
  $('#stcNote').hidden = !b.stcSales;
  $('#stcNote').textContent = `Also ${sar(b.stcGross)} SAR from ${b.stcSales} STC Pay sale${b.stcSales === 1 ? '' : 's'}, already in your STC account. It isn't part of transfers.`;

  const rows = $('#bdRows');
  if (!d.bySchemes.length) {
    rows.innerHTML = '<tr><td colspan="6" class="empty">No paid sales yet. Your fees and earnings appear here after your first sale.</td></tr>';
  } else {
    rows.replaceChildren(...d.bySchemes.map((s) => {
      const tr = document.createElement('tr');
      const name = cell(tr, d.schemes[s.scheme] || s.scheme);
      const sub = document.createElement('span'); sub.className = 'sub rate-sub'; sub.textContent = `${s.n} sale${s.n === 1 ? '' : 's'}. ${rateText(d.rates[s.scheme])}`; name.append(sub);
      if (s.scheme === 'stc') sub.textContent = `${s.n} sale${s.n === 1 ? '' : 's'}. No fee, paid to your STC account`;
      cell(tr, s.n, 'num-cell sales-col'); cell(tr, sar(s.gross), 'num-cell'); cell(tr, s.scheme === 'stc' ? 'No fee, paid directly' : rateText(d.rates[s.scheme]), 'rate-col');
      cell(tr, '−' + sar(s.fee), 'num-cell'); cell(tr, sar(s.gross - s.fee), 'num-cell');
      return tr;
    }));
  }
  const foot = document.createElement('tr');
  const th = document.createElement('th'); th.scope = 'row'; th.textContent = b.stcSales ? 'Total, card sales' : 'Total'; foot.append(th);
  cell(foot, b.sales, 'num-cell sales-col'); cell(foot, sar(b.gross), 'num-cell'); cell(foot, '', 'rate-col');
  cell(foot, '−' + sar(b.fee), 'num-cell'); cell(foot, sar(b.net), 'num-cell');
  $('#bdFoot').replaceChildren(foot);

  const box = $('#bankBox');
  if (!d.bankEnabled) {
    box.innerHTML = '<p class="muted">Bank transfers aren\'t switched on yet. Ask the organisers.</p>';
  } else if (d.bank) {
    box.innerHTML = '<div class="bank-card"><small>Bank account</small><b></b><span class="iban"></span></div><button type="button" class="btn ghost sm" id="editBank" style="margin-top:10px">Change bank account</button>';
    box.querySelector('b').textContent = d.bank.holder_name;
    box.querySelector('.iban').textContent = `IBAN ending ${d.bank.iban_last4}`;
    $('#editBank').onclick = openBank;
  } else {
    box.innerHTML = '<p class="muted">Add the bank account your money should go to.</p><button type="button" class="btn ghost" id="addBank" style="margin-top:10px">Add bank account</button>';
    $('#addBank').onclick = openBank;
  }

  const open = d.payouts.find((p) => p.status === 'requested');
  const n = $('#trNotice'), btn = $('#trBtn'), help = $('#trHelp');
  n.hidden = true; btn.disabled = true; help.textContent = '';
  btn.textContent = b.available ? `Transfer ${sar(b.available)} SAR` : 'Transfer';
  if (open) {
    n.hidden = false; n.innerHTML = '<div><b>Transfer requested</b><span></span></div>';
    n.querySelector('span').textContent = `${sar(open.amount_halalas)} SAR is waiting for the organisers to send it.`;
    if (d.bank) { const e = $('#editBank'); if (e) e.disabled = true; }
  } else if (!d.transfersOpen) help.textContent = 'Transfers open after the market closes. Keep selling.';
  else if (!d.bankEnabled) help.textContent = '';
  else if (!d.bank) help.textContent = 'Add your bank account to transfer.';
  else if (b.available < d.minPayout) help.textContent = `You can transfer once you have at least ${sar(d.minPayout)} SAR.`;
  else { btn.disabled = false; help.textContent = `Goes to the account ending ${d.bank.iban_last4}.`; }

  const list = $('#payoutList');
  if (!d.payouts.length) { list.innerHTML = '<li class="an-empty" style="display:block">No transfers yet.</li>'; return; }
  list.replaceChildren(...d.payouts.map((p) => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="pill"></span><span class="who"><b></b><span></span></span><span class="badge"></span>';
    const [cls, label] = STATUS[p.status];
    const pill = li.querySelector('.pill'); pill.className = `pill ${cls}`; pill.textContent = label;
    const when = new Date((p.processed_at || p.requested_at) * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    li.querySelector('b').textContent = `To the account ending ${p.iban_last4}`;
    li.querySelector('.who span').textContent = p.status === 'sent' ? `Sent ${when}. Reference ${p.reference}`
      : p.status === 'rejected' ? `${when}. ${p.note}. Your money is back in your balance.` : `Requested ${when}`;
    li.querySelector('.badge').textContent = sar(p.amount_halalas);
    return li;
  }));
}

/* ---------- bank account form ---------- */
function ibanOk(v) {
  if (!/^SA\d{2}\d{2}[0-9A-Z]{18}$/.test(v)) return false;
  const m = (v.slice(4) + v.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0; for (const ch of m) r = (r * 10 + Number(ch)) % 97;
  return r === 1;
}
const IBAN_HINT = '24 characters starting with SA. It\'s in your banking app or on a bank statement.';
function openBank() {
  $('#bankForm').reset(); $('#bankErr').textContent = '';
  if (moneyData?.bank) $('#b-holder').value = moneyData.bank.holder_name;
  $('#h-iban').className = 'help'; $('#h-iban').textContent = IBAN_HINT;
  $('#bankDlg').showModal(); $('#b-holder').focus();
}
$('#b-iban').addEventListener('input', (e) => {
  const raw = e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 24);
  e.target.value = raw.replace(/(.{4})/g, '$1 ').trim();
  const h = $('#h-iban');
  if (!raw) { h.className = 'help'; h.textContent = IBAN_HINT; e.target.removeAttribute('aria-invalid'); }
  else if (raw.length < 24) { h.className = 'help'; h.textContent = `${raw.length} of 24 characters`; e.target.removeAttribute('aria-invalid'); }
  else if (ibanOk(raw)) { h.className = 'help ok'; h.textContent = 'Valid Saudi IBAN'; e.target.setAttribute('aria-invalid', 'false'); }
  else { h.className = 'help bad'; h.textContent = 'This IBAN doesn\'t check out. Look for a typing mistake.'; e.target.setAttribute('aria-invalid', 'true'); }
});
$('#bankForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#bankErr'); err.textContent = '';
  const iban = $('#b-iban').value.replace(/\s/g, '');
  if ($('#b-holder').value.trim().length < 3) { err.textContent = 'Enter the account holder\'s full name.'; return $('#b-holder').focus(); }
  if (!ibanOk(iban)) { err.textContent = 'Check the IBAN. It starts with SA and has 24 characters.'; return $('#b-iban').focus(); }
  if (!$('#b-confirm').checked) { err.textContent = 'Tick the box to confirm whose account this is.'; return $('#b-confirm').focus(); }
  if (!$('#b-pass').value) { err.textContent = 'Enter your password.'; return $('#b-pass').focus(); }
  const btn = $('#bankSave'); busy(btn, true, 'Saving…');
  try {
    await api('/bank', { method: 'PUT', body: JSON.stringify({ holder: $('#b-holder').value, iban, confirm: true, password: $('#b-pass').value }) });
    $('#bankForm').reset(); $('#bankDlg').close(); toast('Bank account saved.'); loadMoney();
  } catch (x) { err.textContent = x.message; }
  finally { busy(btn, false); $('#b-pass').value = ''; }
});

/* ---------- transfer request ---------- */
$('#trBtn').onclick = () => {
  $('#payForm').reset(); $('#payErr').textContent = '';
  $('#payAmt').textContent = `${sar(moneyData.balance.available)} SAR`;
  $('#payTo').textContent = `${moneyData.bank.holder_name}, IBAN ending ${moneyData.bank.iban_last4}`;
  $('#payDlg').showModal(); $('#p-pass').focus();
};
$('#payForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#paySend'); $('#payErr').textContent = '';
  if (!$('#p-pass').value) { $('#payErr').textContent = 'Enter your password.'; return; }
  busy(btn, true, 'Requesting…');
  try {
    const r = await api('/payouts', { method: 'POST', body: JSON.stringify({ password: $('#p-pass').value }) });
    $('#payDlg').close(); toast(`Transfer of ${sar(r.amount_halalas)} SAR requested.`); loadMoney();
  } catch (x) { $('#payErr').textContent = x.message; }
  finally { busy(btn, false); $('#p-pass').value = ''; }
});
document.querySelectorAll('dialog [data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
addEventListener('hashchange', () => { if (!$('#viewTabs').hidden) showView(location.hash === '#money' ? 'money' : 'sell'); });
