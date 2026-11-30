// How the owner values copies, as Settings shows it (components/ValuationSettings.jsx).
//
// The server keeps each condition's share of the Near Mint price (0.85 for Lightly
// Played: shared/copyAttributes.mjs); a person thinks in how much less it is worth
// ("15% off"), so that is what the boxes hold, converted on the way in and out.
import { DEFAULT_CONDITION_FACTORS, readConditionFactors } from '../../../shared/copyAttributes.mjs';

// The conditions that take something off; Near Mint is the price itself.
export const DISCOUNTED_CONDITIONS = ['Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'];

// The session user's valuation settings, each at its default when the stored
// profile predates them: valued by condition, the default shares, and a copy added
// without a price paid given that day's value.
export function valuationSettings(user) {
  return {
    byCondition: user?.value_by_condition == null ? true : !!user.value_by_condition,
    factors: readConditionFactors(user?.condition_factors ?? null),
    defaultPricePaid: user?.default_price_paid == null ? true : !!user.default_price_paid,
  };
}

// 0.85 -> 15 (percent off Near Mint), to a tenth of a percent.
export const percentOff = (share) => Math.round((1 - Number(share)) * 1000) / 10;

// What a box holds: a percent from 0 to 100 -> the share, or null for anything else.
export function shareFromPercentOff(value) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (text === '' || !/^\d*\.?\d+$/.test(text)) return null;
  const pct = Number(text);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  return Math.round((100 - pct) * 1000) / 100000;
}

// The boxes for a set of shares: { condition: '15', ... }.
export function percentBoxes(factors) {
  return Object.fromEntries(DISCOUNTED_CONDITIONS.map(c => [c, String(percentOff(factors[c]))]));
}

// The boxes as shares to save, or null when one of them is not a percent.
export function sharesFromBoxes(boxes) {
  const out = {};
  for (const condition of DISCOUNTED_CONDITIONS) {
    const share = shareFromPercentOff(boxes[condition]);
    if (share == null) return null;
    out[condition] = share;
  }
  return out;
}

// Whether the boxes say something other than the saved shares.
export function boxesChanged(boxes, factors) {
  return DISCOUNTED_CONDITIONS.some(c => shareFromPercentOff(boxes[c]) !== factors[c]);
}

export const DEFAULT_PERCENT_BOXES = percentBoxes(DEFAULT_CONDITION_FACTORS);
