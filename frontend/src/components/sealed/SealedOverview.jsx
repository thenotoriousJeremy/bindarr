import { useState } from 'react';
import { LayoutGrid, List, PackageOpen, Package, Plus, SlidersHorizontal, SquareCheck, X } from 'lucide-react';
import ProductPicture from './ProductPicture';
import EmptyState from '../EmptyState';
import MultiSelectDropdown from '../MultiSelectDropdown';
import Price from '../Price';
import ViewToggle from '../ViewToggle';
import { gameLabel } from '../../utils/games';
import { priceText } from '../../utils/formatPrice';
import { NO_FILTERS, dayText, filterCount, filterPurchases, nowAndGain, sealedTotals } from '../../utils/sealedView';
import { provenanceText } from '../../utils/transferView';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { useFx } from '../../utils/useFx';
import { useLongPress } from '../../utils/useLongPress';
import { useT } from '../../utils/i18n';

const VIEW_KEY = 'bindarr_sealed_view';
const savedView = () => { try { return localStorage.getItem(VIEW_KEY) === 'pictures' ? 'pictures' : 'table'; } catch { return 'table'; } };

// Only your own purchases with something still sealed can be shared.
const canShare = (p) => p.is_owner && p.sealed_count > 0;

export default function SealedOverview({ purchases, loading, game, elsewhere, filters, onFilters, showClaimed, onShowClaimed, opening, onAdd, onOpen, onChanged, showToast }) {
  const { t, locale } = useT();
  const { fx, currency } = useFx();
  const [view, setView] = useState(savedView);
  const [panel, setPanel] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [saving, setSaving] = useState(false);

  const list = filterPurchases(purchases, filters);
  const totals = sealedTotals(purchases, currency, fx);
  const set = (key) => (value) => onFilters({ ...filters, [key]: value });
  const active = filterCount(filters) + (showClaimed ? 1 : 0);
  const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const names = purchases.map(p => p.product_name);

  const shareable = list.filter(canShare);
  const chosen = purchases.filter(p => canShare(p) && picked.has(p.id));
  const allChosen = shareable.length > 0 && shareable.every(p => picked.has(p.id));
  const toggle = (id) => setPicked((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()); };
  const press = useLongPress((id) => { setSelecting(true); setPicked(now => new Set(now).add(id)); });

  const activate = (p) => {
    if (press.fired.current) { press.fired.current = false; return; }
    if (selecting) { if (canShare(p)) toggle(p.id); return; }
    onOpen(p);
  };

  const share = async (availableToAll) => {
    setSaving(true);
    try {
      const { data } = await sendJson('/api/sealed/purchases/bulk-sharing', 'PUT', { purchase_ids: chosen.map(p => p.id), available_to_all: availableToAll });
      setPicked(new Set());
      showToast?.(t('sealed.sharingUpdated', { count: Number(data.updated) || 0 }));
      onChanged();
    } catch (err) {
      showToast?.(failureText(t, err, 'sealed.errSave'), { error: true });
    } finally {
      setSaving(false);
    }
  };

  // What the name alone does not say.
  const about = (p) => [
    !game && gameLabel(p.game),
    names.indexOf(p.product_name) !== names.lastIndexOf(p.product_name) && [p.store, dayText(p.purchase_date, locale)].filter(Boolean).join(', '),
    !p.is_owner && (p.is_claimed ? t('sealed.claimedFromShared') : t('sealed.boughtBy', { user: p.buyer_username })),
    p.is_owner && p.available_to_all && p.sealed_count > 0 && t('sealed.shared'),
    p.source_unit_id && p.source_product_name && t('sealed.unboxedFromProduct', { product: p.source_product_name, unit: p.source_unit_number }),
    provenanceText(t, p),
  ].filter(Boolean).join(' · ');

  const counts = (p) => [p.sealed_count > 0 && t('sealed.nSealed', { count: p.sealed_count }), p.opened_count > 0 && t('sealed.nOpened', { count: p.opened_count })].filter(Boolean).join(', ');
  const unknown = <span className="sealed-unknown" title={t('sealed.noValue')}>?</span>;
  const gainOf = (gain) => (gain == null ? <span className="sealed-unknown">–</span>
    : <b className={gain < 0 ? 'home-down' : 'home-up'}>{gain < 0 ? '−' : '+'}{priceText(Math.abs(gain))}</b>);
  const openButton = (p) => p.sealed_count > 0 && (
    <button type="button" className="finder-chip" disabled={opening.busy} onClick={() => opening.open(p)}
      aria-label={`${t(p.is_owner || p.is_claimed ? 'sealed.openOne' : 'sealed.openAndClaim')}: ${p.product_name}`}>
      <PackageOpen size={16} aria-hidden="true" /> {t(p.is_owner || p.is_claimed ? 'sealed.openOne' : 'sealed.openAndClaim')}
    </button>
  );
  const checkbox = (p) => (
    <input type="checkbox" checked={picked.has(p.id)} disabled={!canShare(p)} onChange={() => toggle(p.id)} aria-label={t('sealed.selectPurchase', { product: p.product_name })} />
  );

  const title = [
    t('sealed.nSealed', { count: totals.sealed }),
    totals.value && (totals.value.total != null
      ? t('sealed.worth', { price: priceText(totals.value.total, totals.value.currency) })
      : t('sealed.worth', { price: totals.value.subtotals.map(x => priceText(x.amount, x.currency)).join(' + ') })),
    totals.unvalued > 0 && t('sealed.unvalued', { count: totals.unvalued }),
  ].filter(Boolean).join(', ');

  const head = (
    <div className="cards-head">
      <div className="cards-title">
        <h2>{t('nav.sealed')}</h2>
        {purchases.length > 0 && <p title={totals.value?.converted ? t('fx.convertedTotal', { currency: totals.value.currency, date: totals.value.date }) : undefined}>{title}</p>}
      </div>
      <div className="cards-tools">
        {(purchases.length > 0 || showClaimed) && (
          <>
            <button type="button" className="finder-chip" aria-expanded={panel} aria-label={active ? t('sealed.filterN', { count: active }) : t('sealed.filter')} onClick={() => setPanel(!panel)}>
              <SlidersHorizontal size={16} aria-hidden="true" /> <span className="sealed-wide">{active ? t('sealed.filterN', { count: active }) : t('sealed.filter')}</span>
              {active > 0 && <span className="sealed-phone">{active}</span>}
            </button>
            <button type="button" className="finder-chip" aria-pressed={selecting} title={t('collection.selectHint')} aria-label={t(selecting ? 'bulk.done' : 'collection.select')} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
              <SquareCheck size={16} aria-hidden="true" /> <span className="sealed-wide">{t(selecting ? 'bulk.done' : 'collection.select')}</span>
            </button>
          </>
        )}
        {/* With nothing bought yet, the one button is in the middle of the page. */}
        {purchases.length > 0 && (
          <button type="button" className="btn btn-secondary" aria-label={t('sealed.addProduct')} onClick={onAdd}>
            <Plus size={18} aria-hidden="true" /> <span className="sealed-wide">{t('sealed.addProduct')}</span><span className="sealed-phone">{t('common.add')}</span>
          </button>
        )}
      </div>
    </div>
  );

  const filterPanel = panel && (
    <div className="glass-panel sealed-filters">
      <input type="search" className="input-control sealed-search" value={filters.search} onChange={(e) => set('search')(e.target.value)} placeholder={t('sealed.searchPlaceholder')} aria-label={t('sealed.searchPlaceholder')} />
      <select className="select-control" value={filters.type} onChange={(e) => set('type')(e.target.value)} aria-label={t('sealed.filterType')}>
        <option value="">{t('sealed.allTypes')}</option>
        {unique(purchases.map(p => p.sealed_type)).map(type => <option key={type} value={type}>{type}</option>)}
      </select>
      <select className="select-control" value={filters.status} onChange={(e) => set('status')(e.target.value)} aria-label={t('sealed.filterStatus')}>
        <option value="">{t('sealed.allStatuses')}</option>
        <option value="sealed">{t('sealed.hasSealedUnits')}</option>
        <option value="opened">{t('sealed.hasOpenedUnits')}</option>
      </select>
      <MultiSelectDropdown label={t('sealed.filterExpansion')} allLabel={t('sealed.allExpansions')} value={filters.expansions} onChange={set('expansions')}
        options={unique(purchases.flatMap(p => p.expansions || [])).map(e => ({ value: e, label: e }))} />
      <label className="sealed-check">
        <input type="checkbox" checked={showClaimed} onChange={(e) => onShowClaimed(e.target.checked)} />
        {t('sealed.showClaimedByOthers')}
      </label>
      {(active > 0 || filters.search) && (
        <button type="button" className="finder-link" onClick={() => { onFilters(NO_FILTERS); onShowClaimed(false); }}><X size={15} aria-hidden="true" /> {t('collection.clearFilters')}</button>
      )}
      <ViewToggle value={view} onChange={(value) => { setView(value); try { localStorage.setItem(VIEW_KEY, value); } catch { /* private mode */ } }} options={[
        { value: 'table', label: t('collection.listView'), icon: List },
        { value: 'pictures', label: t('collection.galleryView'), icon: LayoutGrid },
      ]} />
    </div>
  );

  if (loading) return <>{head}<p className="home-note" role="status">{t('common.loading')}</p></>;
  if (!purchases.length) {
    return (
      <>
        {head}
        {filterPanel}
        <EmptyState icon={Package} title={game && elsewhere ? t('sealed.emptyGame', { game: gameLabel(game, true) }) : t('sealed.nothing')} body={t('sealed.emptyHint')}>
          <button type="button" className="btn btn-primary" onClick={onAdd}><Plus size={18} aria-hidden="true" /> {t('sealed.addProduct')}</button>
        </EmptyState>
      </>
    );
  }

  return (
    <>
      {head}
      {filterPanel}
      {selecting && (
        <div className="glass-panel sealed-selection">
          <span role="status">{t('sealed.selectedPurchases', { count: chosen.length })}</span>
          {shareable.length > 0 && (
            <button type="button" className="finder-link" onClick={() => setPicked(allChosen ? new Set() : new Set(shareable.map(p => p.id)))}>
              {t(allChosen ? 'sealed.deselectFiltered' : 'sealed.selectFiltered', { count: shareable.length })}
            </button>
          )}
          <button type="button" className="finder-chip" disabled={!chosen.length || saving} onClick={() => share(true)}>{t('sealed.makeSelectedAvailable')}</button>
          <button type="button" className="finder-chip" disabled={!chosen.length || saving} onClick={() => share(false)}>{t('sealed.makeSelectedPrivate')}</button>
        </div>
      )}

      {!list.length && <p className="home-note">{t('sealed.noFilterMatches')}</p>}
      {list.length > 0 && view === 'pictures' && (
        <ul className="sealed-tiles">
          {list.map((p) => {
            const { now } = nowAndGain(p, currency, fx);
            return (
              <li key={p.id}>
                <button type="button" className="glass-panel" onClick={() => activate(p)} {...(canShare(p) ? press.handlers(p.id) : {})}
                  aria-pressed={selecting && canShare(p) ? picked.has(p.id) : undefined}>
                  <ProductPicture purchase={p} />
                  <b>{p.product_name}</b>
                  <small>{[counts(p), about(p)].filter(Boolean).join(' · ')}</small>
                  {now ? <Price value={now.amount} currency={now.currency} /> : <small>{t('sealed.noValue')}</small>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {list.length > 0 && view === 'table' && (
        <div className="glass-panel sealed-table-box">
          <table className="sealed-table">
            <thead>
              <tr>
                <th scope="col">{t('sealed.colProduct')}</th>
                <th scope="col">{t('sealed.sealed')}</th>
                <th scope="col">{t('sealed.opened')}</th>
                <th scope="col">{t('sealed.colPaid')}</th>
                <th scope="col">{t('sealed.colNow')}</th>
                <th scope="col">{t('sealed.colGain')}</th>
                <th scope="col">{t('sealed.colNext')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const { now, gain } = nowAndGain(p, currency, fx);
                const line = about(p);
                return (
                  <tr key={p.id}>
                    <th scope="row">
                      {selecting && checkbox(p)}
                      <ProductPicture purchase={p} />
                      <button type="button" onClick={() => activate(p)} {...(canShare(p) ? press.handlers(p.id) : {})}>
                        <b>{p.product_name}</b>
                        <small className="sealed-phone">{counts(p)}</small>
                        {line && <small>{line}</small>}
                      </button>
                    </th>
                    <td className="sealed-wide"><b>{p.sealed_count || '–'}</b></td>
                    <td className="sealed-wide">{p.opened_count || '–'}</td>
                    <td className="sealed-wide">{p.unit_price == null ? unknown : priceText(p.unit_price)}</td>
                    <td className="sealed-now">{now ? <b><Price value={now.amount} currency={now.currency} /></b> : unknown}</td>
                    <td className="sealed-wide">{gainOf(gain)}</td>
                    <td className="sealed-wide">{openButton(p)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="home-note sealed-foot">
        {t('sealed.paidSealed', { price: priceText(totals.paidSealed) })}{' '}
        {totals.opened > 0 && `${t('sealed.paidAll', { price: priceText(totals.paidAll), count: totals.opened })} `}
        {t('sealed.openingHint')}
      </p>
    </>
  );
}
