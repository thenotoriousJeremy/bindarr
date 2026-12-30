import { useState } from 'react';
import { ArrowLeft, HandCoins, MoreHorizontal, PackageOpen, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import CopyRows from './CopyRows';
import LinkCards from './LinkCards';
import PurchasePanel from './PurchasePanel';
import Pulled from './Pulled';
import GoneThing from '../GoneThing';
import MenuButton from '../MenuButton';
import Price from '../Price';
import { gameLabel } from '../../utils/games';
import { priceText } from '../../utils/formatPrice';
import { canOpen, dayText, isMine, seenParts, unitToOpen } from '../../utils/sealedView';
import { provenanceText } from '../../utils/transferView';
import { setTabParam } from '../../utils/router';
import { trashUndo, undoToast } from '../../utils/undo';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { useAdoptGame } from '../../utils/useAdoptGame';
import { useApi } from '../../utils/useApi';
import { useCurrentGame } from '../../utils/currentGame';
import { useShownTrigger } from '../../utils/useShownTrigger';
import { useT } from '../../utils/i18n';
import { collectionOf } from '../../utils/sharedCollection';

// One purchase: its units, what it is worth, what came out of the opened ones.
export default function ProductPage({ active, statsTrigger, id, purchase, loading, opening, onChanged, onEdit, showToast, onProposeTrade, onSell, onProposeCard, onViewTrade, nav }) {
  const { t, locale } = useT();
  const shown = useShownTrigger(statsTrigger, active);
  const [version, setVersion] = useState(0);
  const units = useApi(`/api/sealed/purchases/${id}?show_claimed_by_others=1`, null, { deps: [shown, version] });
  const list = units.data?.units || [];
  const [chosen, setChosen] = useState(null);
  const opened = list.find(u => u.id === chosen && u.opened_at && u.can_view_cards) || list.find(u => u.opened_at && u.can_view_cards) || null;
  const pulled = useApi(opened ? `/api/sealed/units/${opened.id}/cards` : null, null, { deps: [shown, version] });
  const cards = opened ? pulled.data?.cards || [] : [];
  const [linking, setLinking] = useState(null);
  const [busy, setBusy] = useState(false);
  const game = useCurrentGame();
  // Its buyer has the list of what is in one to change; anybody else reads it.
  const recipe = useApi(purchase && (!purchase.is_owner || collectionOf()) && purchase.template_id ? `/api/sealed/templates/${purchase.template_id}` : null, null, { deps: [shown] });
  const parts = purchase?.is_owner && !collectionOf() ? [] : seenParts(purchase) || recipe.data?.template?.components || [];
  useAdoptGame(active, purchase?.game || null);

  const changed = () => { setVersion(v => v + 1); onChanged(); };
  const back = () => setTabParam('sealed', null);

  if (!purchase) {
    if (loading) return <p className="home-note" role="status">{t('common.loading')}</p>;
    return <GoneThing kind="purchase" id={id} all={t('sealed.all')} onAll={back} onBack={onChanged} showToast={showToast} />;
  }

  // Do something to the purchase, then read it again.
  const run = async (job, errorKey) => {
    setBusy(true);
    try {
      await job();
      changed();
    } catch (err) {
      showToast?.(failureText(t, err, errorKey), { error: true });
    } finally {
      setBusy(false);
    }
  };
  const refresh = () => run(async () => {
    await sendJson(`/api/sealed/purchases/${id}/refresh-value`, 'POST');
    showToast?.(t('sealed.valueRefreshed'));
  }, 'sealed.errRefresh');
  const openAll = () => run(async () => {
    const { data } = await sendJson(`/api/sealed/purchases/${id}/open-all`, 'PUT');
    showToast?.(t('sealed.nOpened', { count: Number(data.opened) || 0 }));
  }, 'common.errSave');
  const remove = async () => {
    try {
      const { data } = await sendJson(`/api/sealed/purchases/${id}`, 'DELETE');
      showToast?.(t('toast.deleted', { name: purchase.product_name }), undoToast(trashUndo(data), { showToast, t, onDone: onChanged }));
      back();
      onChanged();
    } catch (err) {
      showToast?.(failureText(t, err, 'sealed.errDelete'), { error: true });
    }
  };
  const open = async (unit) => { await opening.open(purchase, unit); setVersion(v => v + 1); };

  const here = list.filter(u => u.claimed_by_user_id == null || u.claimed_by_me);
  const sealed = here.filter(u => !u.opened_at);
  const next = unitToOpen(list);
  const sellable = list.find(u => !u.opened_at && isMine(u, purchase));
  const openable = list.filter(u => canOpen(u));
  const refreshable = !!(purchase.is_owner && purchase.product_id && purchase.sealed_count > 0);
  const menu = [
    purchase.is_owner && { key: 'change', label: t('common.edit'), Icon: Pencil, onSelect: () => onEdit(purchase) },
    refreshable && { key: 'refresh', label: t('sealed.refreshMarketValue'), Icon: RefreshCw, disabled: busy, onSelect: refresh },
    openable.length > 1 && { key: 'all', label: t('sealed.markAllOpen'), Icon: PackageOpen, disabled: busy, onSelect: openAll },
    purchase.is_owner && { key: 'delete', label: t('common.delete'), Icon: Trash2, danger: true, onSelect: remove },
  ].filter(Boolean);

  const facts = [
    !game && gameLabel(purchase.game),
    purchase.sealed_type || t('addMenu.sealed'),
    purchase.set_name,
    !purchase.is_owner && t('sealed.boughtBy', { user: purchase.buyer_username }),
    !purchase.is_owner && [purchase.store, dayText(purchase.purchase_date, locale), purchase.unit_price != null && t('panel.each', { price: priceText(purchase.unit_price) })].filter(Boolean).join(' · '),
    purchase.is_claimed && t('sealed.claimedFromShared'),
    provenanceText(t, purchase),
    purchase.source_unit_id && (purchase.source_product_name
      ? t('sealed.unboxedFromProduct', { product: purchase.source_product_name, unit: purchase.source_unit_number })
      : t('sealed.unboxedNote')),
    purchase.expected_cards_per_unit > 0 && t('cards.nCards', { count: Number(purchase.expected_cards_per_unit) }),
    purchase.contents_note,
    parts.length > 0 && `${t('sealed.contents')}: ${parts.map(c => `${c.quantity}× ${c.component_type === 'card' ? (c.card_id || t('sealed.componentCard')) : c.product_name}`).join(', ')}`,
    purchase.is_owner && purchase.notes,
  ].filter(Boolean);

  const valueSince = dayText(purchase.market_value_at, locale);
  const price = (
    <section className="glass-panel home-panel sealed-price">
      <header>
        <h2>{t('find.price')}</h2>
        <strong>{purchase.market_value == null ? t('panel.noPrice') : <Price value={purchase.market_value} currency={purchase.market_value_source === 'tcgcsv' ? 'USD' : undefined} />}</strong>
      </header>
      <p className="home-note">
        {purchase.market_value == null ? t('sealed.noValueHint') : t(purchase.market_value_source === 'tcgcsv' ? 'sealed.valueTcgplayer' : 'sealed.valueTyped', { date: valueSince })}
      </p>
      {refreshable && <button type="button" className="finder-link" disabled={busy} onClick={refresh}><RefreshCw size={15} aria-hidden="true" /> {t('sealed.refreshMarketValue')}</button>}
    </section>
  );

  const purchasePanel = (purchase.is_owner || cards.length > 0) && (
    <PurchasePanel purchase={purchase} unit={opened} cards={cards} total={opened ? pulled.data?.split_total : null} version={version} onEdit={onEdit} onChanged={changed} showToast={showToast} />
  );

  return (
    <>
      <button type="button" className="finder-link sealed-back" onClick={back}><ArrowLeft size={16} aria-hidden="true" /> {t('nav.sealed')}</button>
      <div className="cards-head sealed-product-head">
        <div className="cards-title">
          <h2>{purchase.product_name}</h2>
          {units.data && <p>{t('sealed.nSealed', { count: sealed.length })}, {t('sealed.nOpened', { count: here.length - sealed.length })}</p>}
        </div>
        <div className="cards-tools">
          {sellable && onSell && (
            <button type="button" className="btn btn-secondary" onClick={() => onSell(sellable)}><HandCoins size={18} aria-hidden="true" /> {t('sealed.sellOne')}</button>
          )}
          {next && (
            <button type="button" className="btn btn-primary" disabled={opening.busy} onClick={() => open(next)}>
              <PackageOpen size={18} aria-hidden="true" /> {t(isMine(next, purchase) ? 'sealed.openOne' : 'sealed.openAndClaim')}
            </button>
          )}
          {menu.length > 0 && (
            <MenuButton label={t('sealed.more')} buttonClassName="btn btn-secondary btn-icon-only" groups={[{ items: menu }]}>
              <MoreHorizontal size={18} aria-hidden="true" />
            </MenuButton>
          )}
        </div>
      </div>
      <p className="home-note sealed-facts">{facts.join(' · ')}</p>

      {units.error && <p className="home-note">{t('sealed.errLoad')}</p>}
      <div className="sealed-columns">
        <div>
          <CopyRows purchase={purchase} units={units.data ? list : null} selected={opened?.id} onSelect={setChosen} opening={opening} onOpenUnit={open}
            onReseal={async (unit) => { await opening.reseal(unit); setVersion(v => v + 1); }} onLink={setLinking} onChanged={changed} showToast={showToast} onProposeTrade={onProposeTrade} onSell={onSell} />
          {price}
        </div>
        <div>
          {opened && (
            <Pulled key={opened.id} unit={opened} several={list.filter(u => u.opened_at).length > 1} cards={pulled.data ? cards : null} cost={pulled.data?.cost}
              onScan={() => opening.scan(purchase, opened)} onLink={() => setLinking(opened)} onChanged={changed} showToast={showToast} onProposeCard={onProposeCard} onViewTrade={onViewTrade} nav={nav} />
          )}
          {purchasePanel}
        </div>
      </div>
      {linking && <LinkCards purchase={purchase} unit={linking} version={version} onClose={() => setLinking(null)} onLinked={() => { setLinking(null); setChosen(linking.id); changed(); }} showToast={showToast} />}
    </>
  );
}
