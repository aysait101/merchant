// Small shared helpers for every page.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export const sar = (halalas) => (halalas / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch('/api' + path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  } catch {
    const e = new Error('No connection. Check your internet and try again.'); e.status = 0; throw e;
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || `Something went wrong (${r.status}).`); e.status = r.status; e.data = d; throw e; }
  return d;
}

export function toast(msg, kind = '') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const t = document.createElement('div');
  t.className = `toast ${kind}`; t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), 3800);
}

export function busy(btn, on, label) {
  if (on) {
    btn.dataset.label = btn.textContent; btn.disabled = true;
    btn.innerHTML = '<span class="spin" aria-hidden="true"></span>';
    btn.append(document.createTextNode(label || btn.dataset.label));
  } else { btn.disabled = false; btn.textContent = btn.dataset.label || btn.textContent; }
}

// Accessible yes/no dialog built on <dialog>. Resolves true or false.
export function confirmBox({ title, body, yes = 'Confirm', no = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.innerHTML = `<div class="dlg"><h3></h3><p class="muted" style="margin-top:8px"></p>
      <div class="dlg-actions"><button class="btn ghost" value="no"></button><button class="btn ${danger ? 'danger' : ''}" value="yes"></button></div></div>`;
    d.querySelector('h3').textContent = title;
    d.querySelector('p').textContent = body;
    const [bn, by] = d.querySelectorAll('button');
    bn.textContent = no; by.textContent = yes;
    bn.onclick = () => d.close('no'); by.onclick = () => d.close('yes');
    d.addEventListener('close', () => { resolve(d.returnValue === 'yes'); d.remove(); });
    document.body.append(d); d.showModal(); by.focus();
  });
}

export function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s} seconds ago`;
  const m = Math.round(s / 60); return m === 1 ? '1 minute ago' : `${m} minutes ago`;
}

export function watchConnection() {
  const bar = document.createElement('div');
  bar.className = 'offline'; bar.textContent = 'You are offline. Changes will not be saved until the connection is back.';
  bar.hidden = navigator.onLine; document.body.append(bar);
  addEventListener('online', () => { bar.hidden = true; });
  addEventListener('offline', () => { bar.hidden = false; });
}
