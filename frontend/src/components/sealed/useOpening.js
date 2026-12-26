import { useState } from 'react';
import { setOpeningUnit } from '../../utils/openingUnit';
import { LEGACY_GAME, hasFeature } from '../../utils/games';
import { goToTab } from '../../utils/router';
import { unitToOpen } from '../../utils/sealedView';
import { fetchJson, sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';

// Opening a unit, sealing it again, and going to scan what came out of it. `onChanged`
// is told of every change.
export function useOpening({ showToast, onChanged }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);

  const scan = (purchase, unit) => {
    setOpeningUnit({ id: unit.id, name: purchase.product_name, game: purchase.game || LEGACY_GAME, price: purchase.unit_price });
    goToTab('scan');
  };

  const reseal = async (unit) => {
    try {
      await sendJson(`/api/sealed/units/${unit.id}/open`, 'PUT', { opened: false });
      setOpeningUnit(null);
      onChanged();
    } catch (err) {
      showToast?.(failureText(t, err, 'common.errSave'), { error: true });
    }
  };

  // Open `unit`, or the next one there is to open. A product with a list of contents has
  // them added, and the toast says so; anything else is scanned.
  const open = async (purchase, unit = null) => {
    setBusy(true);
    try {
      const next = unit || unitToOpen((await fetchJson(`/api/sealed/purchases/${purchase.id}`)).data.units || []);
      if (!next) { showToast?.(t('sealed.noneToOpen')); return; }
      const { data } = await sendJson(`/api/sealed/units/${next.id}/open`, 'PUT', { opened: true });
      onChanged();
      const applied = data.applied || [];
      const count = (type) => applied.filter(c => c.component_type === type).reduce((n, c) => n + (c.quantity || 1), 0);
      const undo = { onAction: () => reseal(next) };
      if (applied.length) {
        showToast?.(t('sealed.recipeAppliedParts', { cards: t('cards.nCards', { count: count('card') }), packs: t('sealed.packCount', { count: count('product') }) }), undo);
        return;
      }
      showToast?.(t('sealed.openedOne', { name: purchase.product_name }), undo);
      if (hasFeature(purchase.game || LEGACY_GAME, 'scan')) scan(purchase, next);
    } catch (err) {
      showToast?.(failureText(t, err, 'common.errSave'), { error: true });
    } finally {
      setBusy(false);
    }
  };

  return { open, reseal, scan, busy };
}
