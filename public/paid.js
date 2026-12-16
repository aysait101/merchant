// Landing page after HALA's checkout. The seller's screen is the source of truth
// (it only turns green after the signed webhook arrives), never this page.
const q = new URLSearchParams(location.search);
if (q.get('cancelled')) {
  document.getElementById('title').textContent = 'Payment cancelled';
  document.getElementById('body').textContent = 'No money was taken. Scan the code again to retry.';
}
