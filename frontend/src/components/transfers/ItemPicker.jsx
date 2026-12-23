import { useDeferredValue, useMemo, useState } from 'react';
import { AlertTriangle, SlidersHorizontal, X } from 'lucide-react';
import { getFoilOverlayClass, getPrintingBadgeLabel, getPrintingBadgeStyle } from '../../utils/cardPrinting';
import { getCardRarityBorder, getRarityBadgeLabel, getRarityBadgeStyle } from '../../utils/cardRarity';
import { sortCardsByOrder } from '../../utils/cardSort';
import { LEGACY_GAME } from '../../utils/games';
import { useMixedGames } from '../../utils/mixedGames';
import { useT } from '../../utils/i18n';
import { itemDetails, worthOf } from '../../utils/tradeView';
import { useFx } from '../../utils/useFx';
import { cardLocationLabel, itemCollator, itemKey, itemLabel, matchesItemFilters } from '../../utils/transferView';
import CardImage from '../CardImage';
import MixedBar from '../MixedBar';
import TransferField from './TransferField';
import VirtualRows from './VirtualRows';
import { TradeLine } from './parts';

const SORT_CRITERIA = {
  'name-asc': [{ by: 'name', dir: 'asc' }],
  'name-desc': [{ by: 'name', dir: 'desc' }],
  'set-asc': [{ by: 'set', dir: 'asc' }, { by: 'number', dir: 'asc' }],
  'number-asc': [{ by: 'number', dir: 'asc' }, { by: 'name', dir: 'asc' }],
};

function sortItems(items, sort, t, setsList) {
  const normalized = items.map(item => ({ ...item, name: itemLabel(item) || '' }));
  if (sort === 'location-asc') {
    return normalized.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'card' ? -1 : 1;
      const byLocation = itemCollator.compare(cardLocationLabel(a, t), cardLocationLabel(b, t));
      return byLocation || itemCollator.compare(a.name, b.name);
    });
  }
  if (sort === 'qty-desc') {
    return normalized.sort((a, b) => (Number(b.quantity) || 1) - (Number(a.quantity) || 1));
  }
  return sortCardsByOrder(normalized, SORT_CRITERIA[sort] || SORT_CRITERIA['name-asc'], undefined, setsList);
}

// A new list each render would make the sort below run on every key press.
const NO_SETS = [];

const gameOf = (item) => String(item.game || LEGACY_GAME).toLowerCase();

const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const detailLine = { color: 'var(--text-secondary)', fontSize: '0.8rem', ...ellipsis };
const plainButton = { border: 0, padding: 0, background: 'transparent', cursor: 'pointer', textAlign: 'left' };

function ItemThumb({ item }) {
  const { t } = useT();
  const isCard = item.type === 'card';
  const foil = isCard ? getFoilOverlayClass(item.printing) : null;
  const printingBadge = isCard && item.printing !== 'Normal' ? getPrintingBadgeLabel(item.printing, t) : null;
  return (
    <>
      {isCard ? (
        <CardImage card={item} alt="" loading="lazy" draggable={false}
          style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'var(--radius-sm)' }} />
      ) : item.image_url ? (
        <img src={item.image_url} alt="" loading="lazy" onError={event => { event.currentTarget.style.visibility = 'hidden'; }}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      ) : null}
      {foil && <div className={foil} style={{ borderRadius: 'var(--radius-sm)' }} />}
      {isCard && (
        <span style={{
          position: 'absolute', top: '3px', left: '3px', zIndex: 2, fontSize: '0.55rem', fontWeight: 900,
          padding: '2px 3px', borderRadius: '3px', textTransform: 'uppercase', ...getRarityBadgeStyle(item.rarity),
        }}>
          {getRarityBadgeLabel(item.rarity)}
        </span>
      )}
      {printingBadge && (
        <span style={{
          position: 'absolute', right: '3px', bottom: '3px', zIndex: 2, fontSize: '0.55rem', fontWeight: 800,
          padding: '2px 3px', borderRadius: '3px', border: '1px solid rgba(255, 255, 255, 0.2)', ...getPrintingBadgeStyle(item.printing),
        }}>
          {printingBadge}
        </span>
      )}
    </>
  );
}

// One side of a proposal: your own items to offer, or (isRequest) the other
// member's items to ask for. Filters belong to the caller, so they survive a
// switch between the composer's pages.
export default function ItemPicker({
  idPrefix,
  items,
  selected,
  onPick,
  onQuantity,
  filters,
  onFiltersChange,
  isRequest = false,
  locationOptions = [],
  setsList = NO_SETS,
  searchText,
  emptyText,
  onShowDetails,
  onToggleSealedTrade,
  sealedTradeBusy = false,
}) {
  const { t } = useT();
  const { show, currency } = useFx();
  const [filtering, setFiltering] = useState(filters.type !== 'all' || !!filters.location);
  // Sorted once per inventory and order, not per key press: filtering keeps the
  // order. The list follows the box a render later, so typing never waits on it.
  const sorted = useMemo(() => sortItems(items, filters.sort, t, setsList), [items, filters.sort, t, setsList]);
  const applied = useDeferredValue(filters);
  // Those of the game the app is in, and on asking of the others too.
  const { shown, bar } = useMixedGames(sorted, gameOf);
  const filteredItems = useMemo(() => shown.filter(item => matchesItemFilters(item, applied)), [shown, applied]);
  const selectedItems = useMemo(() => items.filter(item => selected[itemKey(item)]), [items, selected]);
  const updateFilter = (key, value) => onFiltersChange(current => ({ ...current, [key]: value }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      {selectedItems.length > 0 && (
        <ul className="trade-chosen" aria-label={t('transfer.selectedItems')}>
          {selectedItems.map((item) => {
            const label = itemLabel(item) || t('transfer.unknownItem');
            return (
              <TradeLine key={itemKey(item)} item={{ ...item, quantity: selected[itemKey(item)].quantity }}
                more={[item.type === 'card' && !isRequest && cardLocationLabel(item, t)]} onOpen={() => onShowDetails(item)}>
                <button type="button" className="finder-tool" aria-label={t('transfer.removeSelected', { item: label })} title={t('transfer.removeSelected', { item: label })} onClick={() => onPick(item, false)}>
                  <X size={17} aria-hidden="true" />
                </button>
              </TradeLine>
            );
          })}
        </ul>
      )}
      {bar && <MixedBar {...bar} sentence="transfer.mixed" />}
      <div className="trade-search">
        <input
          id={`${idPrefix}-search`}
          className="input-control"
          type="search"
          value={filters.query}
          placeholder={searchText}
          aria-label={searchText}
          onChange={event => updateFilter('query', event.target.value)}
        />
        <button type="button" className="finder-chip" aria-expanded={filtering} onClick={() => setFiltering(!filtering)}><SlidersHorizontal size={15} aria-hidden="true" /> {t('trades.filter')}</button>
      </div>
      {filtering && <div className="trade-filters">
        <TransferField id={`${idPrefix}-type`} label={t('transfer.filterType')}>
          <select id={`${idPrefix}-type`} className="select-control" value={filters.type} onChange={event => updateFilter('type', event.target.value)}>
            <option value="all">{t('transfer.allItems')}</option>
            <option value="card">{t('transfer.cardsOnly')}</option>
            <option value="sealed">{t('transfer.sealedOnly')}</option>
          </select>
        </TransferField>
        {!isRequest && (
          <TransferField id={`${idPrefix}-location`} label={t('transfer.filterLocation')}>
            <select id={`${idPrefix}-location`} className="select-control" value={filters.location} onChange={event => updateFilter('location', event.target.value)}>
              <option value="">{t('transfer.anyLocation')}</option>
              {locationOptions.map(location => <option key={location.key} value={location.key}>{location.label}</option>)}
            </select>
          </TransferField>
        )}
        <TransferField id={`${idPrefix}-sort`} label={t('collection.sortBy')}>
          <select id={`${idPrefix}-sort`} className="select-control" value={filters.sort} onChange={event => updateFilter('sort', event.target.value)}>
            <option value="name-asc">{t('collection.sort.name-asc')}</option>
            <option value="name-desc">{t('collection.sort.name-desc')}</option>
            <option value="qty-desc">{t('collection.sort.qty-desc')}</option>
            <option value="set-asc">{t('collection.sort.set-asc')}</option>
            <option value="number-asc">{t('collection.sort.number-asc')}</option>
            {!isRequest && <option value="location-asc">{t('transfer.sortLocation')}</option>}
          </select>
        </TransferField>
      </div>}
      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
        {t('transfer.selectedCount', { count: Object.keys(selected).length })}
        {filteredItems.length > 0 && <span role="status">{` · ${t('transfer.shownCount', { count: filteredItems.length })}`}</span>}
      </div>
      {filteredItems.length === 0 ? (
        <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', padding: '0.5rem 0' }}>
          {items.length === 0 ? emptyText : t('transfer.noFilterResults')}
        </div>
      ) : (
        <VirtualRows
          items={filteredItems}
          keyOf={itemKey}
          resetKey={applied}
          label={t('transfer.shownCount', { count: filteredItems.length })}
          columns="repeat(auto-fill, minmax(min(260px, 100%), 1fr))"
          gap="0.65rem"
          style={{ maxHeight: '24rem', padding: '0.1rem' }}
          renderItem={(item, index) => {
            const key = itemKey(item);
            const checked = Boolean(selected[key]);
            const label = itemLabel(item);
            const isCard = item.type === 'card';
            const worth = worthOf(item, currency);
            const copies = isCard ? Number(item.quantity) || 1 : 1;
            const heldByDeck = isCard ? Number(item.checked_out_qty) || 0 : 0;
            return (
              <article key={key} data-index={index} role="listitem" aria-setsize={filteredItems.length} aria-posinset={index + 1}
                className="glass-panel" style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.6rem', minWidth: 0 }}>
                <input type="checkbox" checked={checked} aria-label={label} onChange={event => onPick(item, event.target.checked)} />
                <button
                  type="button"
                  aria-label={t('transfer.viewDetails', { item: label })}
                  onClick={() => onShowDetails(item)}
                  style={{
                    ...plainButton,
                    position: 'relative',
                    width: '3.75rem',
                    height: '5.2rem',
                    flex: '0 0 auto',
                    overflow: 'hidden',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--surface-2)',
                    ...(isCard ? getCardRarityBorder(item.rarity) : {}),
                  }}
                >
                  <ItemThumb item={item} />
                </button>
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                  <button
                    type="button"
                    aria-label={t('transfer.viewDetails', { item: label })}
                    onClick={() => onShowDetails(item)}
                    style={{ ...plainButton, ...ellipsis, color: 'var(--text-strong)', fontSize: '0.95rem', fontWeight: 700 }}
                  >
                    {label}
                  </button>
                  {/* Wraps: a condition cut off at "Moderately…" is no use in a trade. */}
                  <span style={{ ...detailLine, whiteSpace: 'normal' }}>
                    {[...itemDetails(t, item), isCard && !isRequest && cardLocationLabel(item, t)].filter(Boolean).join(' · ')}
                  </span>
                  {(worth || copies > 1) && (
                    <span style={{ color: 'var(--text-primary)', fontSize: '0.85rem' }}>
                      {[worth && show(worth.amount, worth.currency).text, copies > 1 && t('transfer.availableQuantity', { count: copies })].filter(Boolean).join(' · ')}
                    </span>
                  )}
                  {heldByDeck > 0 && !isRequest && (
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', color: 'var(--accent-yellow)', fontSize: '0.78rem' }}>
                      <AlertTriangle size={12} aria-hidden="true" /> {t('transfer.heldByDeck', { count: heldByDeck })}
                    </span>
                  )}
                  {copies > 1 && checked && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                      {t('transfer.quantity')}
                      <input
                        type="number"
                        className="input-control"
                        min="1"
                        max={copies}
                        value={selected[key].quantity}
                        onChange={event => onQuantity(item, event.target.value)}
                        style={{ width: '4.5rem', padding: '0.45rem 0.55rem' }}
                      />
                    </label>
                  )}
                  {onToggleSealedTrade && item.type === 'sealed' && (
                    <button type="button" className="btn btn-secondary" disabled={sealedTradeBusy}
                      style={{ alignSelf: 'flex-start', padding: '0.35rem 0.55rem', fontSize: '0.8rem' }}
                      onClick={() => onToggleSealedTrade(item)}>
                      {item.is_trade ? t('transfer.unmarkTrade') : t('transfer.markTrade')}
                    </button>
                  )}
                </div>
              </article>
            );
          }}
        />
      )}
    </div>
  );
}
