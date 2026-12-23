import { totalPrices } from '../../utils/convertPrice';
import { priceText } from '../../utils/formatPrice';
import { useFx } from '../../utils/useFx';

// What a container is worth, in the display currency: a function of its row that gives the
// text, or null for nothing priced. A currency there is no rate for stays on its own.
export function useWorth() {
  const { fx, currency } = useFx();
  return (location) => {
    const amounts = Object.entries(location.worth || {}).filter(([, amount]) => amount > 0).map(([from, amount]) => ({ currency: from, amount }));
    if (!amounts.length) return null;
    const { subtotals, total, currency: shown } = totalPrices(amounts, currency, fx);
    return total == null ? subtotals.map(p => priceText(p.amount, p.currency)).join(' + ') : priceText(total, shown);
  };
}
