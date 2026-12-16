// Card fees the seller pays. Defaults are HALA's published POS rates (hala.com, Dec 2026):
//   mada 0.8% capped at 160 SAR, GCC cards 2% capped at 37.5 SAR,
//   Visa / Mastercard 2.25% (+1 SAR when the sale is 250 SAR or less), Amex 2.5% + 1 SAR.
// Online and payment-link rates in your HALA contract may differ: organisers can change
// them on the Payouts page, and each sale keeps the fee that applied when it was paid.

export const SCHEMES = {
  mada: 'mada',
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  gcc: 'GCC network card',
};

// Display names, including STC Pay sales that sellers record themselves (no fee, paid directly).
export const SCHEME_NAMES = { ...SCHEMES, stc: 'STC Pay (paid directly)' };

// pct: percent of the sale; fixed: halalas added; fixedUpTo: only add `fixed` when the sale is at or below this (halalas, null = always);
// cap: maximum fee in halalas (null = no cap). vat: percent added on top of the fee (0 if HALA's price includes it).
export const DEFAULT_RATES = {
  mada: { pct: 0.8, fixed: 0, fixedUpTo: null, cap: 16000 },
  gcc: { pct: 2, fixed: 0, fixedUpTo: null, cap: 3750 },
  visa: { pct: 2.25, fixed: 100, fixedUpTo: 25000, cap: null },
  mastercard: { pct: 2.25, fixed: 100, fixedUpTo: 25000, cap: null },
  amex: { pct: 2.5, fixed: 100, fixedUpTo: null, cap: null },
  vat: 0,
};

export async function getSettings(env) {
  const rows = (await env.DB.prepare('SELECT key, value FROM settings').all()).results;
  const s = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  return {
    rates: { ...DEFAULT_RATES, ...(s.rates || {}) },
    transfersOpen: s.transfersOpen ?? false,
    stcEnabled: s.stcEnabled ?? false,
    boothFee: s.boothFee ?? 50000,          // 500 SAR
    boothFeeRequired: s.boothFeeRequired ?? true,
    minPayout: s.minPayout ?? 1000, // 10 SAR
  };
}

export async function saveSetting(env, key, value) {
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, JSON.stringify(value)).run();
}

export function normaliseScheme(s) {
  const v = String(s || '').toLowerCase();
  if (v.includes('mada')) return 'mada';
  if (v.includes('master')) return 'mastercard';
  if (v.includes('amex') || v.includes('american')) return 'amex';
  if (v.includes('gcc')) return 'gcc';
  if (v.includes('visa')) return 'visa';
  return 'visa'; // unknown card type: charge the Visa rate rather than under-count fees
}

export function feeFor(rates, scheme, amount) {
  const r = rates[scheme] || rates.visa;
  let fee = Math.round((amount * r.pct) / 100);
  if (r.fixed && (r.fixedUpTo == null || amount <= r.fixedUpTo)) fee += r.fixed;
  if (r.cap != null) fee = Math.min(fee, r.cap);
  if (rates.vat) fee = Math.round(fee * (1 + rates.vat / 100));
  return Math.min(fee, amount);
}

export function validateRates(input) {
  const out = { vat: Number(input?.vat ?? 0) };
  if (!(out.vat >= 0 && out.vat <= 30)) throw new Error('VAT must be between 0 and 30%.');
  for (const k of Object.keys(SCHEMES)) {
    const r = input?.[k] || {};
    const pct = Number(r.pct), fixed = Math.round(Number(r.fixed || 0));
    const cap = r.cap === null || r.cap === '' || r.cap === undefined ? null : Math.round(Number(r.cap));
    const fixedUpTo = r.fixedUpTo === null || r.fixedUpTo === '' || r.fixedUpTo === undefined ? null : Math.round(Number(r.fixedUpTo));
    if (!(pct >= 0 && pct <= 10)) throw new Error(`${SCHEMES[k]}: percent must be between 0 and 10.`);
    if (!(fixed >= 0 && fixed <= 1000)) throw new Error(`${SCHEMES[k]}: fixed fee must be between 0 and 10 SAR.`);
    if (cap !== null && !(cap >= 0)) throw new Error(`${SCHEMES[k]}: cap must be a positive amount.`);
    if (fixedUpTo !== null && !(fixedUpTo >= 0)) throw new Error(`${SCHEMES[k]}: limit must be a positive amount.`);
    out[k] = { pct, fixed, fixedUpTo, cap };
  }
  return out;
}
