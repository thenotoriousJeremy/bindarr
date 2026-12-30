import { Suspense, useState } from 'react';
import { ArrowRight, Camera, Link2, X } from 'lucide-react';
import CardImage from '../CardImage';
import { priceText } from '../../utils/formatPrice';
import { displayName } from '../../utils/languages';
import { printingLabel } from '../../utils/cardOptions';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { historyUndo, undoToast } from '../../utils/undo';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';
import { lazyWithReload } from '../../utils/lazyWithReload';

const OpenedCard = lazyWithReload(() => import('../finder/OpenedCard'));

const FIRST = 10;

// What came out of an opened unit: the dearest cards, and all of them on request, where
// one that does not belong can be taken off again. A card opens its panel. `cards` is null while it is read, and
// `cost` says what the unit cost and how much of it no card carries yet.
export default function Pulled({ unit, several, cards, cost, onScan, onLink, onChanged, showToast, onProposeCard, onViewTrade, nav }) {
  const { t } = useT();
  const { show } = useFx();
  const [all, setAll] = useState(false);
  const [opened, setOpened] = useState(null); // what OpenedCard shows
  const open = (card) => setOpened({ entries: [card.entry_id] });
  const worth = (card) => show(card.value, card.price_currency).amount;
  const sorted = [...(cards || [])].sort((a, b) => worth(b) - worth(a));
  const count = sorted.reduce((n, c) => n + (c.quantity || 1), 0);

  const unlink = async (card) => {
    try {
      const { data } = await sendJson('/api/collection/bulk', 'POST', { entry_ids: [card.entry_id], action: 'set_sealed_unit', value: null });
      showToast?.(t('lists.removed', { name: displayName(card) }), undoToast(historyUndo(data), { showToast, t, onDone: onChanged }));
      onChanged();
    } catch (err) {
      showToast?.(failureText(t, err, 'common.errSave'), { error: true });
    }
  };

  return (
    <section className="glass-panel home-panel sealed-pulled">
      <header>
        <h2>{several ? t('sealed.cameOutOfUnit', { n: unit.unit_number }) : t('sealed.cameOut')}</h2>
        <button type="button" className="finder-link" onClick={onScan}><Camera size={16} aria-hidden="true" /> {t('sealed.scanMore')}</button>
      </header>
      {!cards && <p className="home-note" role="status">{t('common.loading')}</p>}
      {cards && !count && <p className="home-note">{t('cards.empty')}</p>}
      {!all && (
        <ul className="sealed-cards">
          {sorted.slice(0, FIRST).map(card => (
            <li key={card.entry_id}>
              <button type="button" onClick={() => open(card)}>
                <CardImage card={card} alt="" loading="lazy" />
                <span><b>{displayName(card)}</b><span>{show(card.value, card.price_currency).text}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {all && (
        <ul className="sealed-card-rows">
          {sorted.map(card => (
            <li key={card.entry_id}>
              <button type="button" onClick={() => open(card)}>
                <b>{card.quantity > 1 ? `${card.quantity}× ` : ''}{displayName(card)}</b>
                <small>{[card.set_name, printingLabel(t, card.printing, card.game), card.purchase_price != null && t('compartment.paid', { price: priceText(card.purchase_price) })].filter(Boolean).join(' · ')}</small>
              </button>
              <span>{show(card.value, card.price_currency).text}</span>
              <button type="button" className="finder-tool" onClick={() => unlink(card)} title={t('common.remove')} aria-label={`${t('common.remove')}: ${displayName(card)}`}>
                <X size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {count > 0 && cost?.left > 0 && <p className="home-note">{t('sealed.costLeft', { left: priceText(cost.left), total: priceText(cost.total) })}</p>}
      <div className="sealed-links">
        {count > 0 && (
          <button type="button" className="finder-link" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t('find.fewer') : t('sealed.allCards', { count })} <ArrowRight size={15} aria-hidden="true" />
          </button>
        )}
        {all && nav && <button type="button" className="finder-link" onClick={() => nav.showCards({ sealedLinkFilter: [unit.id] })}>{t('sealed.showInCards')}</button>}
        <button type="button" className="finder-link" onClick={onLink}><Link2 size={15} aria-hidden="true" /> {t('sealed.linkCards')}</button>
      </div>
      {opened && (
        <Suspense fallback={null}>
          <OpenedCard what={opened} onClose={() => setOpened(null)} onChanged={onChanged} showToast={showToast}
            onShowCopy={nav && ((card) => { setOpened(null); nav.showCopy(card); })} onProposeTrade={onProposeCard} onViewTrade={onViewTrade} />
        </Suspense>
      )}
    </section>
  );
}
