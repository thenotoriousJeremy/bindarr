import { useState } from 'react';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { currencySymbol, priceText } from '../../utils/formatPrice';
import { historyUndo, undoToast } from '../../utils/undo';
import { useT } from '../../utils/i18n';

// Link these cards to an opened unit and share a price over them, by what each is worth
// or evenly. The price starts as the unit's own and can be changed.
export default function ShareMethod({ entryIds, unit, price, label, onDone, showToast }) {
  const { t } = useT();
  const [total, setTotal] = useState(price != null ? String(price) : '');
  const [busy, setBusy] = useState(false);

  const apply = async (method) => {
    const amount = parseFloat(total);
    if (!(amount >= 0)) { showToast?.(t('split.errNoTotal'), { error: true }); return; }
    setBusy(true);
    try {
      const { data } = await sendJson('/api/collection/bulk', 'POST', { entry_ids: entryIds, action: 'link_sealed_unit', value: { unit_id: unit.id, total: amount, method } });
      // Not the server's message: it is English and writes a dollar sign.
      showToast?.(t('split.appliedTotal', { total: priceText(amount) }), undoToast(historyUndo(data), { showToast, t, onDone }));
      onDone?.();
    } catch (err) {
      showToast?.(failureText(t, err, 'split.failed'), { error: true });
    } finally {
      setBusy(false);
    }
  };

  const off = busy || !entryIds.length;
  return (
    <div className="sealed-share">
      <label>
        <span>{label}</span>
        <span className="copy-money">
          <i aria-hidden="true">{currencySymbol()}</i>
          <input className="input-control" type="number" step="0.01" min="0" value={total} placeholder="0.00" aria-label={t('split.totalPaid')} onChange={(e) => setTotal(e.target.value)} />
        </span>
      </label>
      <div title={t('split.methodHint')}>
        <button type="button" className="finder-chip" disabled={off} onClick={() => apply('weighted')}>{t('split.byValue')}</button>
        <button type="button" className="finder-chip" disabled={off} onClick={() => apply('equal')}>{t('split.evenly')}</button>
      </div>
    </div>
  );
}
