// Landing page after HALA's checkout. The seller's screen is the source of truth
// (it only turns green after the signed webhook arrives), never this page.
if (new URLSearchParams(location.search).get('cancelled')) {
  const card = document.getElementById('card');
  card.className = 'solo-card tone-warn';
  document.getElementById('title').textContent = 'Payment cancelled';
  document.getElementById('body').textContent = 'No money was taken. Scan the seller\'s code again to try once more.';
}
