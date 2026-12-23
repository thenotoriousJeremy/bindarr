import { useMemo } from 'react';
import { totalPrices } from '../../utils/convertPrice';
import { priceText } from '../../utils/formatPrice';
import { valueParts } from '../../utils/setCompletion';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';
import { failureText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';

// A { currency: amount } total in the reader's currency where all of it converts,
// else side by side; null where there is no price.
export function useMoney() {
  const { fx, currency } = useFx();
  return useMemo(() => (value) => {
    const parts = valueParts(value);
    if (!parts.length) return null;
    const all = totalPrices(parts.map(([cur, amount]) => ({ amount, currency: cur })), currency, fx);
    return all.total != null ? priceText(all.total, all.currency) : parts.map(([cur, v]) => priceText(v, cur)).join(' + ');
  }, [fx, currency]);
}

// "Want them": builds or refreshes the list of what a deck is short of.
export function useWantMissing(showToast) {
  const { t } = useT();
  return async (deckId) => {
    try {
      const { data } = await sendJson(`/api/decks/${deckId}/missing-list`, 'POST');
      showToast(data.copies > 0 ? t('lists.missingBuilt', { count: data.copies }) : t('lists.missingNone'));
    } catch (err) {
      showToast(failureText(t, err, 'lists.errMissing'), { error: true });
    }
  };
}
