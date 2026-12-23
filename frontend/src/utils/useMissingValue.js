import { totalPrices } from './convertPrice.js';
import { priceText } from './formatPrice.js';
import { valueParts } from './setCompletion.js';
import { useFx } from './useFx.js';
import { useT } from './i18n.jsx';

// "about $212": what the cards somebody lacks come to, from { missing_value, unpriced_missing }
// of the set-completion answers; "at least" where some of them have no price, null where none
// has. In one currency when all of it converts, else each side by side, never summed.
export function useMissingValue() {
  const { t } = useT();
  const { fx, currency } = useFx();
  return ({ missing_value: value, unpriced_missing: unpriced } = {}) => {
    const parts = valueParts(value);
    if (!parts.length) return null;
    const all = totalPrices(parts.map(([cur, amount]) => ({ amount, currency: cur })), currency, fx);
    const text = all.total != null ? priceText(all.total, all.currency) : parts.map(([cur, v]) => priceText(v, cur)).join(' + ');
    return t(unpriced ? 'sets.atLeast' : 'sets.about', { value: text });
  };
}
