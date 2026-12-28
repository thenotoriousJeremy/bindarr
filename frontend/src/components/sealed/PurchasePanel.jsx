import { useState } from 'react';
import { Pencil } from 'lucide-react';
import Contents from './Contents';
import ShareMethod from './ShareMethod';
import { isDeviceMode } from '../../apiBase';
import { priceText } from '../../utils/formatPrice';
import { dayText, seenParts } from '../../utils/sealedView';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { displayName } from '../../utils/languages';
import { useApi } from '../../utils/useApi';
import { useT } from '../../utils/i18n';
import { collectionOf } from '../../utils/sharedCollection';

// Which opened unit this purchase was inside, so what that one cost is shared with it.
function CameOutOf({ purchase, version, onChanged, showToast }) {
  const { t } = useT();
  const { data } = useApi('/api/sealed/units?opened=1', null, { deps: [version] });
  const [saving, setSaving] = useState(false);
  const units = (data?.units || []).filter(u => u.purchase_id !== purchase.id);
  if (!units.length && !purchase.source_unit_id) return null;

  const save = async (value) => {
    setSaving(true);
    try {
      const { data: saved } = await sendJson(`/api/sealed/purchases/${purchase.id}/source-unit`, 'PUT', { source_unit_id: value ? Number(value) : null });
      showToast?.(saved.unit_price == null ? t('common.saved') : t('sealed.sourcePriceAllocated', { price: priceText(saved.unit_price) }));
      onChanged();
    } catch (err) {
      showToast?.(failureText(t, err, 'common.errSave'), { error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sealed-setting">
      <div>
        <label htmlFor="sealed-source"><b>{t('panel.came')}</b></label>
        <small>{t('sealed.sourceLinkHint')}</small>
      </div>
      <select id="sealed-source" className="select-control" value={purchase.source_unit_id || ''} disabled={saving || !data} onChange={(e) => save(e.target.value)}>
        <option value="">{t('sealed.notLinked')}</option>
        {units.map(u => <option key={u.id} value={u.id}>{[u.product_name, t('sealed.unitLabel', { n: u.unit_number }), u.set_name].filter(Boolean).join(' · ')}</option>)}
      </select>
    </div>
  );
}

// The price of an opened unit, shared over the cards that came out of it.
function SharePrice({ purchase, unit, cards, total, onChanged, showToast }) {
  const { t } = useT();
  const count = cards.reduce((n, c) => n + (c.quantity || 1), 0);
  const priced = cards.filter(c => c.purchase_price > 0).sort((a, b) => b.purchase_price - a.purchase_price);
  return (
    <div className="sealed-setting sealed-setting--down">
      <ShareMethod key={`${unit.id}/${total ?? ''}`} entryIds={cards.map(c => c.entry_id)} unit={unit} price={total ?? purchase.unit_price}
        label={t('sealed.shareOver', { count })} onDone={onChanged} showToast={showToast} />
      {priced.length > 1 && priced[0].purchase_price > priced[priced.length - 1].purchase_price && (
        <small>{t('sealed.shared2', { most: priceText(priced[0].purchase_price), name: displayName(priced[0]), least: priceText(priced[priced.length - 1].purchase_price) })}</small>
      )}
    </div>
  );
}

// The purchase itself, for its buyer: what was paid, what is in one, who may open one,
// and what it came out of. Whoever opened a unit can share its price over its cards.
export default function PurchasePanel({ purchase, unit, cards, total, version, onEdit, onChanged, showToast }) {
  const { t, locale } = useT();
  const [saving, setSaving] = useState(false);
  const share = async () => {
    setSaving(true);
    try {
      await sendJson(`/api/sealed/purchases/${purchase.id}`, 'PUT', { available_to_all: !purchase.available_to_all });
      onChanged();
    } catch (err) {
      showToast?.(failureText(t, err, 'common.errSave'), { error: true });
    } finally {
      setSaving(false);
    }
  };

  const line = [
    t('sealed.nBought', { count: purchase.quantity }), dayText(purchase.purchase_date, locale), purchase.store,
    purchase.unit_price != null && t('panel.each', { price: priceText(purchase.unit_price) }),
  ].filter(Boolean).join(' · ');

  return (
    <section className="glass-panel home-panel sealed-purchase">
      {purchase.is_owner && (
        <>
          <header>
            <div>
              <h2>{purchase.product_name}</h2>
              <p className="home-note">{line}</p>
            </div>
            <button type="button" className="finder-chip" onClick={() => onEdit(purchase)}><Pencil size={15} aria-hidden="true" /> {t('common.edit')}</button>
          </header>
          {/* What is inside a product is the whole server's list, not this collection's. */}
          {!collectionOf() && <Contents productId={purchase.product_id} productName={purchase.product_name} game={purchase.game} seen={seenParts(purchase)} showToast={showToast} onSaved={onChanged} />}
          {/* A phone on its own has nobody to share it with. */}
          {purchase.sealed_count > 0 && !isDeviceMode() && !collectionOf() && (
            <div className="sealed-setting">
              <div>
                <b>{t('sealed.anyoneCanOpen')}</b>
                <small>{t('sealed.whoeverOpens')}</small>
              </div>
              <label className="switch-control">
                <input type="checkbox" checked={!!purchase.available_to_all} disabled={saving} aria-label={t('sealed.anyoneCanOpen')} onChange={share} />
                <span className={`switch-slider ${purchase.available_to_all ? 'active' : ''}`}><span className="switch-knob" /></span>
              </label>
            </div>
          )}
        </>
      )}
      {unit && cards.length > 0 && <SharePrice purchase={purchase} unit={unit} cards={cards} total={total} onChanged={onChanged} showToast={showToast} />}
      {purchase.is_owner && <CameOutOf purchase={purchase} version={version} onChanged={onChanged} showToast={showToast} />}
    </section>
  );
}
