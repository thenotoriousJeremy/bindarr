import { memo, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Search, Trash2, Edit2, LayoutGrid, List, SlidersHorizontal, X, MousePointerClick, Table2, Minus, Plus, Tags } from 'lucide-react';
import { getCardDisplayName, translateJapaneseName, hasJapaneseText } from '../utils/langHelper';
import { useNameDictionaries } from '../utils/useNameDictionaries';
import { priceText } from '../utils/formatPrice';
import Price from './Price';
import { useFx } from '../utils/useFx';
import { totalPrices } from '../utils/convertPrice';
import { CONDITIONS, GRADERS, COPY_FLAGS, printingsFor, conditionLabel, conditionShort, printingLabel } from '../utils/cardOptions';
import { getPrintingBadgeLabel, getPrintingBadgeStyle, getFoilOverlayClass } from '../utils/cardPrinting';
import { getCardRarityBorder, getRarityBadgeLabel, getRarityBadgeStyle } from '../utils/cardRarity';
import { sortCardsByOrder } from '../utils/cardSort';
import { compileCollectionFilter, syntaxErrorText } from '../utils/scryfallSyntax';
import ScryfallSyntaxHelp from './ScryfallSyntaxHelp';
import { useMultiSelect } from '../utils/useMultiSelect';
import { undoToast, historyUndo } from '../utils/undo';
import { duplicateRowFilter, stackCollectionRows, stackCounts, stackKeyOf, stackExtras, spareCopyIds } from '../utils/stackTiles';
import { defaultGameFilter, gameOptions, isGameEnabled, showGamePicker, playsetFor } from '../utils/games';
import { useT } from '../utils/i18n';
import { onActivateKey } from '../utils/a11y';
import { useApi } from '../utils/useApi';
import { LatestRequest, fetchJson, isAbortError } from '../utils/request';
import { loadCollectionPages } from '../utils/collectionPages';
import { useStableCallback } from '../utils/useStableCallback';
import { useShownTrigger } from '../utils/useShownTrigger';
import { apiErrorText } from '../utils/apiError';
import { useTags } from '../utils/useTags';
import { loadStoredUser } from '../utils/storedUser';
import { readColumns, sortRows } from '../utils/collectionTable';
import VirtualGrid from './VirtualGrid';
import SelectionBar, { BarDivider } from './SelectionBar';
import ViewToggle from './ViewToggle';
import CardInspectorModal from './CardInspectorModal';
import TrashModal from './TrashModal';
import AddToDeckSelect from './AddToDeckSelect';
import AddToListSelect from './AddToListSelect';
import { AddSelectedToWishlist } from './WishlistHeart';
import WishlistTab from './WishlistTab';
import ExportShownButton from './ExportShownButton';
import PackPriceSplitter from './PackPriceSplitter';
import CardImage from './CardImage';
import MultiSelectDropdown from './MultiSelectDropdown';
import BulkEditDialog from './BulkEditDialog';
import SellCopiesDialog from './SellCopiesDialog';
import CollectionTable from './CollectionTable';
import SavedViews from './SavedViews';
import TagManager from './TagManager';

const labelStyle = { fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em' };
const barButton = { fontSize: '0.72rem', padding: '0.3rem 0.6rem' };
const barSelect = { fontSize: '0.72rem', maxWidth: '170px', padding: '0.3rem 0.4rem' };

// Maps each Sort By option to sortCardsByOrder criteria so ordering matches the
// storage engine (set = chronological via setsList, type = POKEMON_TYPE_ORDER or
// the MTG card-type order, color = WUBRG). The sorts on what a copy cost and
// what it gained are not card-order schemes and are handled below (CUSTOM_SORTS).
const SORT_CRITERIA = {
  'added-newest': [{ by: 'added_at', dir: 'desc' }, { by: 'entry_id', dir: 'desc' }],
  'added-oldest': [{ by: 'added_at', dir: 'asc' }],
  'name-asc': [{ by: 'name', dir: 'asc' }],
  'name-desc': [{ by: 'name', dir: 'desc' }],
  'price-desc': [{ by: 'price', dir: 'desc' }],
  'price-asc': [{ by: 'price', dir: 'asc' }],
  'set-asc': [{ by: 'set', dir: 'asc' }, { by: 'number', dir: 'asc' }],
  'number-asc': [{ by: 'number', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'rarity-desc': [{ by: 'rarity', dir: 'desc' }, { by: 'name', dir: 'asc' }],
  'rarity-asc': [{ by: 'rarity', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  // Magic: card type (Creature, Instant, Land...); Pokémon: energy type.
  'type-asc': [{ by: 'type', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  // Colour identity in WUBRG order, then Multicolor, then Colorless — the
  // storage engine's colour buckets. 'type' stopped meaning colour for Magic (#88).
  'color-asc': [{ by: 'color', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'language-asc': [{ by: 'language', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'favorite-first': [{ by: 'favorite', dir: 'desc' }, { by: 'added_at', dir: 'desc' }],
};
const CONDITION_RANK = { 'Near Mint': 0, 'Lightly Played': 1, 'Moderately Played': 2, 'Heavily Played': 3, 'Damaged': 4 };
const gainOf = (item) => (Number(item.purchase_price) > 0 ? (Number(item.price_trend) || 0) - Number(item.purchase_price) : null);
const nullsLast = (x, y, dir) => (x == null ? (y == null ? 0 : 1) : y == null ? -1 : (x - y) * dir);
const CUSTOM_SORTS = {
  'qty-desc': (a, b) => (b.quantity || 0) - (a.quantity || 0),
  'paid-desc': (a, b) => nullsLast(Number(a.purchase_price) || null, Number(b.purchase_price) || null, -1),
  'paid-asc': (a, b) => nullsLast(Number(a.purchase_price) || null, Number(b.purchase_price) || null, 1),
  'gain-desc': (a, b) => nullsLast(gainOf(a), gainOf(b), -1),
  'gain-asc': (a, b) => nullsLast(gainOf(a), gainOf(b), 1),
  'condition-asc': (a, b) => (CONDITION_RANK[a.condition] ?? 9) - (CONDITION_RANK[b.condition] ?? 9),
};
const SORT_KEYS = ['added-newest', 'added-oldest', 'name-asc', 'name-desc', 'price-desc', 'price-asc', 'qty-desc', 'set-asc',
  'number-asc', 'type-asc', 'color-asc', 'rarity-desc', 'rarity-asc', 'language-asc', 'favorite-first', 'condition-asc',
  'paid-desc', 'paid-asc', 'gain-desc', 'gain-asc'];

// Everything the screen's view is: what a saved view stores and what the screen
// remembers between visits (in this browser). Defaults are a fresh screen.
const VIEW_DEFAULTS = {
  searchFilter: '', locationFilter: [], rarityFilter: [], conditionFilter: [], graderFilter: [], printingFilter: [],
  setFilter: [], typeFilter: [], supertypeFilter: [], cmcFilter: [], languageFilter: [], sealedLinkFilter: [],
  tagFilter: [], flagFilter: [], minPriceFilter: '', maxPriceFilter: '', paidMin: '', paidMax: '', gainMin: '', gainMax: '',
  addedFrom: '', addedTo: '', deckFilter: '', minQty: '', sortBy: 'added-newest',
  tradeOnly: false, favoriteOnly: false, duplicatesOnly: false, notCheckedOutOnly: false, sparesOnly: false,
  stackCards: true, stackByCondition: false, stackByPrinting: false, viewMode: 'gallery',
  columns: null, tableSort: null,
};
const viewStoreKey = () => `bindarr_collection_view_${(loadStoredUser() || {}).id || 'anon'}`;
function readStoredView() {
  try {
    const raw = localStorage.getItem(viewStoreKey());
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Small labelled field wrapper to keep the filter grid uniform.
function Field({ label, children }) {
  return (
    <div className="form-group" style={{ marginBottom: 0 }}>
      <label style={labelStyle}>{label}</label>
      {children}
    </div>
  );
}

const smallBadge = { fontSize: '0.6rem', fontWeight: 800, padding: '2px 5px', borderRadius: '3px', textTransform: 'uppercase' };

// One gallery tile. Memoized, and every prop is either the row itself, a
// boolean, a number, a string or a stable callback, so a render of the list
// around it skips it entirely. A stacked tile that holds copies of more than one
// finish or condition says so ("+1 FOIL", "MIX") instead of wearing its first
// copy's badges for all of them; in select mode it shows how many of its copies
// are chosen, with −/+ to choose fewer or more.
const CollectionTile = memo(function CollectionTile({ item, selectedCount, selectMode, onActivate, onStep, pressHandlers, tagColors, t }) {
  // A mixed stack looks like most of its copies; the rest are on the badges.
  const mixedFinish = item.stack && item.stack.mixedPrinting;
  const shownPrinting = mixedFinish ? item.stack.dominantPrinting : item.printing;
  const foilClass = getFoilOverlayClass(shownPrinting);
  const total = item.member_ids ? item.member_ids.length : 1;
  const selected = selectedCount > 0 && selectedCount >= total;
  const partly = selectedCount > 0 && selectedCount < total;
  const extras = stackExtras(item.stack);
  const mixedCondition = item.stack && item.stack.mixedCondition;
  const flags = COPY_FLAGS.filter(f => (item.stack ? item.stack.flags[f] : Number(item[f])));
  return (
    <div
      className="tcg-card tilt-card-wrapper"
      style={{ cursor: 'pointer', touchAction: 'pan-y' }}
      role="button" tabIndex={0} aria-pressed={selectMode ? selected : undefined}
      onClick={(e) => onActivate(item, e)} onKeyDown={onActivateKey((e) => onActivate(item, e))}
      {...pressHandlers(item.entry_id)}
    >
      <div className="tcg-card-inner" style={{
        ...getCardRarityBorder(item.rarity),
        ...(selected ? { outline: '3px solid var(--accent-red)', outlineOffset: '2px' } : {}),
        ...(partly ? { outline: '3px dashed var(--accent-red)', outlineOffset: '2px' } : {}),
      }}>
        {selectMode && (
          <div style={{ position: 'absolute', top: '6px', right: '6px', zIndex: 20, minWidth: '22px', height: '22px', borderRadius: '11px', padding: '0 5px', background: selectedCount ? 'var(--accent-red)' : 'rgba(0,0,0,0.6)', border: '2px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-strong)', fontSize: '0.72rem', fontWeight: 900 }}>
            {partly ? `${selectedCount}/${total}` : selected ? '✓' : ''}
          </div>
        )}
        {selectMode && selectedCount > 0 && total > 1 && (
          <div style={{ position: 'absolute', top: '34px', right: '6px', zIndex: 20, display: 'flex', flexDirection: 'column', gap: '3px' }}>
            <button type="button" className="btn btn-secondary btn-icon-only" aria-label={t('stack.selectMore')} disabled={selectedCount >= total}
              onClick={(e) => { e.stopPropagation(); onStep(item, 1); }} style={{ width: 22, height: 22, padding: 0 }}><Plus size={11} /></button>
            <button type="button" className="btn btn-secondary btn-icon-only" aria-label={t('stack.selectFewer')}
              onClick={(e) => { e.stopPropagation(); onStep(item, -1); }} style={{ width: 22, height: 22, padding: 0 }}><Minus size={11} /></button>
          </div>
        )}
        {!selectMode && tagColors && (
          <div aria-hidden="true" style={{ position: 'absolute', top: '8px', right: '8px', zIndex: 15, display: 'flex', gap: '3px' }}>
            {tagColors.split(',').slice(0, 4).map((color, i) => (
              <span key={i} style={{ width: 9, height: 9, borderRadius: '50%', background: color, border: '1px solid rgba(0,0,0,0.4)' }} />
            ))}
          </div>
        )}
        <CardImage card={item} className="tcg-card-image" loading="lazy" draggable={false} />
        {foilClass && (
          <div className={foilClass} style={{ borderRadius: 'var(--radius-sm)' }} />
        )}
        {item.quantity > 1 && (
          <div className="tcg-card-quantity-tag">x{item.quantity}</div>
        )}

        {/* Rarity badge (shared tier system, matches Storage view) */}
        <span style={{
          position: 'absolute', top: '6px', left: '6px', fontSize: '0.55rem', fontWeight: 900, padding: '2px 4px',
          borderRadius: '3px', zIndex: 10, textTransform: 'uppercase', letterSpacing: '0.5px', boxShadow: '0 1px 3px rgba(0,0,0,0.5)',
          ...getRarityBadgeStyle(item.rarity)
        }}>
          {getRarityBadgeLabel(item.rarity)}
        </span>

        {/* Overlay Tags */}
        <div style={{ position: 'absolute', bottom: '6px', left: '6px', right: '6px', display: 'flex', justifyContent: 'space-between', gap: '4px', pointerEvents: 'none', flexWrap: 'wrap' }}>
          {/* One badge in this slot, not two: a slab's grade replaces the
              condition rather than sitting beside it, because they answer
              the same question and the grader's answer is the one that
              counts. A stack of several conditions says "mixed". */}
          {item.grader && item.grader !== 'Raw' ? (
            <span style={{ ...smallBadge, background: 'rgba(250, 204, 21, 0.9)', color: '#1a1a1a', border: '1px solid rgba(255, 255, 255, 0.25)' }}>
              {item.grader}{item.grade != null ? ` ${item.grade}` : ''}
            </span>
          ) : (
            <span title={mixedCondition ? Object.entries(item.stack.conditions).map(([c, n]) => `${n} ${conditionShort(t, c)}`).join(' · ') : undefined}
              style={{ ...smallBadge, background: 'rgba(0, 0, 0, 0.75)', color: 'var(--text-strong)', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
              {mixedCondition ? t('stack.mixedBadge') : conditionShort(t, item.condition)}
            </span>
          )}
          <span style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {flags.map(f => (
              <span key={f} style={{ ...smallBadge, background: f === 'proxy' ? 'rgba(239, 68, 68, 0.85)' : 'rgba(0,0,0,0.75)', color: '#fff', border: '1px solid rgba(255,255,255,0.15)' }}>
                {t(`copyFlag.short.${f}`)}
              </span>
            ))}
            {shownPrinting !== 'Normal' && (
              <span style={{ ...smallBadge, ...getPrintingBadgeStyle(shownPrinting), border: '1px solid rgba(255, 255, 255, 0.2)' }}>
                {getPrintingBadgeLabel(shownPrinting, t, item.game)}
              </span>
            )}
            {extras.map(({ printing, count }) => (
              <span key={printing} style={{ ...smallBadge, ...getPrintingBadgeStyle(printing), border: '1px solid rgba(255, 255, 255, 0.2)' }}>
                +{count} {getPrintingBadgeLabel(printing, t, item.game) || t('sets.normalBadge')}
              </span>
            ))}
          </span>
        </div>
      </div>
      <div className="tcg-card-info">
        <div className="tcg-card-name">{getCardDisplayName(item.name, item.language, item.printed_name)}</div>
        {/* One line, like the name above it: every tile is then the same
            height, which is what lets the grid mount only the rows in view. */}
        <div className="tcg-card-meta tcg-card-meta-single">
          <span style={{ fontSize: '0.7rem' }}>{item.set_name} • #{item.number}</span>
          <span className="tcg-card-price"><Price value={mixedFinish ? item.stack.dominantPrice : item.price_trend} currency={item.price_currency} /></span>
        </div>
      </div>
    </div>
  );
});

// One list-view row; memoized on the same terms as the tile.
const CollectionRow = memo(function CollectionRow({ item, selectedCount, selectMode, onActivate, onEdit, onDelete, pressHandlers, t }) {
  const foilClass = getFoilOverlayClass(item.printing);
  const name = getCardDisplayName(item.name, item.language, item.printed_name);
  const total = item.member_ids ? item.member_ids.length : 1;
  const selected = selectedCount > 0 && selectedCount >= total;
  const finishes = item.stack && item.stack.mixedPrinting
    ? Object.entries(item.stack.printings).map(([p, n]) => `${n} ${printingLabel(t, p, item.game)}`).join(' + ')
    : printingLabel(t, item.printing, item.game);
  const conditions = item.stack && item.stack.mixedCondition
    ? Object.entries(item.stack.conditions).map(([c, n]) => `${n} ${conditionShort(t, c)}`).join(' + ')
    : conditionLabel(t, item.condition);
  return (
    <tr style={selected ? { background: 'rgba(255,71,71,0.12)' } : undefined}>
      <td>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          {selectMode && (
            <input
              type="checkbox"
              checked={selected}
              ref={(el) => { if (el) el.indeterminate = selectedCount > 0 && !selected; }}
              onChange={(e) => onActivate(item, e)}
              aria-label={name}
              style={{ width: '18px', height: '18px', flexShrink: 0, cursor: 'pointer' }}
            />
          )}
          <div
            role="button" tabIndex={-1} onClick={(e) => onActivate(item, e)} onKeyDown={onActivateKey((e) => onActivate(item, e))}
            {...pressHandlers(item.entry_id)}
            style={{ position: 'relative', width: '36px', height: '50px', flexShrink: 0, overflow: 'hidden', borderRadius: '4px', cursor: 'pointer', touchAction: 'pan-y', ...getCardRarityBorder(item.rarity) }}
          >
            <CardImage card={item} className="collection-row-thumbnail" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '4px' }} draggable={false} />
            {foilClass && (
              <div className={foilClass} style={{ borderRadius: '4px' }} />
            )}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div role="button" tabIndex={0} onClick={(e) => onActivate(item, e)} onKeyDown={onActivateKey((e) => onActivate(item, e))} {...pressHandlers(item.entry_id)} style={{ fontWeight: 700, color: 'var(--text-strong)', fontSize: '0.8rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>{name}</div>
            <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <span>{item.set_name} • #{item.number}</span>
              <span style={{ fontSize: '0.55rem', fontWeight: 800, padding: '1px 3px', borderRadius: '3px', flexShrink: 0, ...getRarityBadgeStyle(item.rarity) }}>
                {getRarityBadgeLabel(item.rarity)}
              </span>
            </div>
            <div style={{ fontSize: '0.6rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {finishes} • {conditions}
            </div>
            {!selectMode && (
              <div style={{ display: 'flex', gap: '0.35rem', marginTop: '2px' }}>
                <button className="btn btn-secondary btn-icon-only" style={{ width: '18px', height: '18px', padding: 0, borderRadius: '3px' }} onClick={() => onEdit(item)} title={t('common.edit')} aria-label={t('common.edit')}>
                  <Edit2 size={9} />
                </button>
                <button className="btn btn-danger btn-icon-only" style={{ width: '18px', height: '18px', padding: 0, borderRadius: '3px' }} onClick={() => onDelete(item)} title={t('common.delete')} aria-label={t('common.delete')}>
                  <Trash2 size={9} />
                </button>
              </div>
            )}
          </div>
        </div>
      </td>
      <td style={{ textAlign: 'right', verticalAlign: 'top', paddingTop: '0.6rem' }}>
        {item.quantity > 1 && (
          <div style={{ fontWeight: 700, color: 'var(--text-strong)', fontSize: '0.85rem' }}>x{item.quantity}</div>
        )}
        <div style={{ fontSize: '0.7rem', color: 'var(--accent-yellow)', fontWeight: 600 }}><Price value={item.price_trend} currency={item.price_currency} /></div>
      </td>
    </tr>
  );
});

function CollectionList({ active = true, statsTrigger, onUpdate, showToast, selectedCardFilter, setSelectedCardFilter, onNavigate, setSelectedLocationId, setFocusEntryId, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  // statsTrigger as this tab should see it: held while another tab is showing,
  // so an add or scan elsewhere does not refetch 20,000 rows nobody is looking
  // at, and caught up once this tab is shown again.
  const shownTrigger = useShownTrigger(statsTrigger, active);
  // Containers (the location filter, Move to container) and sets (set order
  // for sorting), refetched with the grid.
  const { data: locationsData } = useApi('/api/locations', null, { deps: [shownTrigger] });
  const locations = useMemo(() => (Array.isArray(locationsData) ? locationsData : []), [locationsData]);
  const { data: setsData } = useApi('/api/sets', null, { deps: [shownTrigger] });
  const setsList = useMemo(() => (Array.isArray(setsData) ? setsData : []), [setsData]);
  const { tags, byId: tagById, create: createTag, reload: reloadTags } = useTags({ deps: [shownTrigger] });

  // The view as it was last left in this browser (a saved view can replace it).
  const [stored] = useState(readStoredView);
  const initial = (key) => (stored[key] !== undefined ? stored[key] : VIEW_DEFAULTS[key]);

  useEffect(() => {
    if (selectedCardFilter) {
      setSearchFilter(selectedCardFilter);
      // Reset after applying so they can clear search manually
      setSelectedCardFilter('');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCardFilter]);

  // UX view state
  const [viewMode, setViewMode] = useState(() => initial('viewMode')); // 'gallery', 'list' or 'table'
  const [inspectorCard, setInspectorCard] = useState(null);
  const [inspectorStartEdit, setInspectorStartEdit] = useState(false);
  const [subTab, setSubTab] = useState('collection'); // 'collection', 'wishlist'
  const [showTrash, setShowTrash] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);
  const [bulkEditing, setBulkEditing] = useState(false);
  const [bulkSelling, setBulkSelling] = useState(false);

  // Search & Filter state
  const [searchFilter, setSearchFilter] = useState(() => initial('searchFilter'));
  // '' | 'pokemon' | 'mtg'. Falls back to a visible game if the Settings default
  // has since been hidden.
  const [gameFilter, setGameFilter] = useState(() => (isGameEnabled(localStorage.getItem('default_game')) ? localStorage.getItem('default_game') : defaultGameFilter()));
  const [locationFilter, setLocationFilter] = useState(() => initial('locationFilter'));
  const [rarityFilter, setRarityFilter] = useState(() => initial('rarityFilter'));
  const [conditionFilter, setConditionFilter] = useState(() => initial('conditionFilter'));
  const [graderFilter, setGraderFilter] = useState(() => initial('graderFilter'));
  const [printingFilter, setPrintingFilter] = useState(() => initial('printingFilter'));
  const [setFilter, setSetFilter] = useState(() => initial('setFilter'));
  const [typeFilter, setTypeFilter] = useState(() => initial('typeFilter'));
  const [supertypeFilter, setSupertypeFilter] = useState(() => initial('supertypeFilter'));
  const [cmcFilter, setCmcFilter] = useState(() => initial('cmcFilter'));
  const [languageFilter, setLanguageFilter] = useState(() => initial('languageFilter'));
  const [sealedLinkFilter, setSealedLinkFilter] = useState(() => initial('sealedLinkFilter'));
  const [tagFilter, setTagFilter] = useState(() => initial('tagFilter'));
  const [flagFilter, setFlagFilter] = useState(() => initial('flagFilter'));
  const [minPriceFilter, setMinPriceFilter] = useState(() => initial('minPriceFilter'));
  const [maxPriceFilter, setMaxPriceFilter] = useState(() => initial('maxPriceFilter'));
  const [paidMin, setPaidMin] = useState(() => initial('paidMin'));
  const [paidMax, setPaidMax] = useState(() => initial('paidMax'));
  const [gainMin, setGainMin] = useState(() => initial('gainMin'));
  const [gainMax, setGainMax] = useState(() => initial('gainMax'));
  const [addedFrom, setAddedFrom] = useState(() => initial('addedFrom'));
  const [addedTo, setAddedTo] = useState(() => initial('addedTo'));
  const [deckFilter, setDeckFilter] = useState(() => initial('deckFilter'));
  const [minQty, setMinQty] = useState(() => initial('minQty'));
  const [sortBy, setSortBy] = useState(() => (SORT_KEYS.includes(initial('sortBy')) ? initial('sortBy') : 'added-newest'));
  const [tradeOnly, setTradeOnly] = useState(() => initial('tradeOnly'));
  const [favoriteOnly, setFavoriteOnly] = useState(() => initial('favoriteOnly'));
  const [duplicatesOnly, setDuplicatesOnly] = useState(() => initial('duplicatesOnly'));
  const [notCheckedOutOnly, setNotCheckedOutOnly] = useState(() => initial('notCheckedOutOnly'));
  const [sparesOnly, setSparesOnly] = useState(() => initial('sparesOnly'));

  // Stacking state (default to stacked)
  const [stackCards, setStackCards] = useState(() => initial('stackCards'));
  const [stackByCondition, setStackByCondition] = useState(() => initial('stackByCondition'));
  const [stackByPrinting, setStackByPrinting] = useState(() => initial('stackByPrinting'));
  // Table view: its columns and the heading it is sorted by.
  const [columns, setColumns] = useState(() => readColumns(initial('columns')));
  const [tableSort, setTableSort] = useState(() => initial('tableSort'));

  // The whole view, for a saved view and for coming back to it next time.
  const viewConfig = useMemo(() => ({
    searchFilter, locationFilter, rarityFilter, conditionFilter, graderFilter, printingFilter, setFilter, typeFilter,
    supertypeFilter, cmcFilter, languageFilter, sealedLinkFilter, tagFilter, flagFilter, minPriceFilter, maxPriceFilter,
    paidMin, paidMax, gainMin, gainMax, addedFrom, addedTo, deckFilter, minQty, sortBy, tradeOnly, favoriteOnly,
    duplicatesOnly, notCheckedOutOnly, sparesOnly, stackCards, stackByCondition, stackByPrinting, viewMode, columns, tableSort,
  }), [searchFilter, locationFilter, rarityFilter, conditionFilter, graderFilter, printingFilter, setFilter, typeFilter,
    supertypeFilter, cmcFilter, languageFilter, sealedLinkFilter, tagFilter, flagFilter, minPriceFilter, maxPriceFilter,
    paidMin, paidMax, gainMin, gainMax, addedFrom, addedTo, deckFilter, minQty, sortBy, tradeOnly, favoriteOnly,
    duplicatesOnly, notCheckedOutOnly, sparesOnly, stackCards, stackByCondition, stackByPrinting, viewMode, columns, tableSort]);
  useEffect(() => {
    try { localStorage.setItem(viewStoreKey(), JSON.stringify(viewConfig)); } catch { /* private mode: not remembered */ }
  }, [viewConfig]);
  const SETTERS = {
    searchFilter: setSearchFilter, locationFilter: setLocationFilter, rarityFilter: setRarityFilter, conditionFilter: setConditionFilter,
    graderFilter: setGraderFilter, printingFilter: setPrintingFilter, setFilter: setSetFilter, typeFilter: setTypeFilter,
    supertypeFilter: setSupertypeFilter, cmcFilter: setCmcFilter, languageFilter: setLanguageFilter, sealedLinkFilter: setSealedLinkFilter,
    tagFilter: setTagFilter, flagFilter: setFlagFilter, minPriceFilter: setMinPriceFilter, maxPriceFilter: setMaxPriceFilter,
    paidMin: setPaidMin, paidMax: setPaidMax, gainMin: setGainMin, gainMax: setGainMax, addedFrom: setAddedFrom, addedTo: setAddedTo,
    deckFilter: setDeckFilter, minQty: setMinQty, sortBy: setSortBy, tradeOnly: setTradeOnly, favoriteOnly: setFavoriteOnly,
    duplicatesOnly: setDuplicatesOnly, notCheckedOutOnly: setNotCheckedOutOnly, sparesOnly: setSparesOnly, stackCards: setStackCards,
    stackByCondition: setStackByCondition, stackByPrinting: setStackByPrinting, viewMode: setViewMode,
    columns: (v) => setColumns(readColumns(v)), tableSort: setTableSort,
  };
  // A saved view: every field it names, and the default for any it does not (a
  // view saved before a filter existed leaves that filter off).
  const applyView = (config) => {
    for (const [key, set] of Object.entries(SETTERS)) {
      set(config && config[key] !== undefined ? config[key] : VIEW_DEFAULTS[key]);
    }
  };

  // The grid's rows: the slim column set, a first page to paint the first
  // screen, then the rest in a few large pages committed together. A refetch
  // (any change elsewhere bumps statsTrigger; a hidden tab waits until shown)
  // keeps the grid as it is until the new rows are in, rather than blanking it
  // to a spinner; and a newer request (Trade only ticked mid-load) always wins
  // over an older one. Every row is an owned copy: the Wishlist sub-tab is the
  // Lists feature's default Wishlist (WishlistTab), not rows of this table.
  const collectionUrl = `/api/collection?list_type=collection&fields=grid${tradeOnly ? '&is_trade=1' : ''}`;
  const { data: collectionData, loading: firstLoad, refreshing, error: loadError, refetch: fetchCollection, mutate, optimistic } = useApi(
    collectionUrl,
    ({ signal, hasData, push }) => loadCollectionPages(collectionUrl, { signal, push: hasData ? null : push }),
    { deps: [shownTrigger] }
  );
  const collectionRaw = useMemo(() => collectionData || [], [collectionData]);

  const stackOptions = useMemo(
    () => (stackCards ? { byCondition: stackByCondition, byPrinting: stackByPrinting } : {}),
    [stackCards, stackByCondition, stackByPrinting]
  );

  // Every row with what the search terms and the table read beyond the row itself:
  // how many copies its stack holds (over the whole collection), its tags' names
  // and its container's name.
  const locationNames = useMemo(() => new Map(locations.map(l => [l.id, l.name])), [locations]);
  const collection = useMemo(() => {
    const counts = stackCounts(collectionRaw, stackOptions);
    return collectionRaw.map(item => ({
      ...item,
      stack_count: counts.get(stackKeyOf(item, stackOptions)) || 1,
      tag_names: (item.tag_ids || []).map(id => tagById.get(id)?.name).filter(Boolean),
      location_name: item.location_id ? (locationNames.get(item.location_id) || null) : null,
    }));
  }, [collectionRaw, stackOptions, tagById, locationNames]);
  const loading = firstLoad && !collectionData;

  // The ids of every tile's copies, for selecting whole stacks (filled below,
  // read through a ref so the long-press handler stays one stable function).
  const membersRef = useRef(new Map());
  const membersOf = useCallback((entryId) => membersRef.current.get(entryId) || [entryId], []);

  // Multi-select / bulk actions — shared long-press + /api/collection/bulk logic.
  const {
    selectMode, setSelectMode, selectedIds, setSelectedIds, toggleMany, clearSelection, exitSelectMode,
    bulkMoveTarget, setBulkMoveTarget, pressHandlers, longPressFired, runBulk,
  } = useMultiSelect({
    showToast,
    membersOf,
    onChanged: ({ ids, action }) => {
      // Gone from the grid at once; the refetch onUpdate triggers confirms it.
      if (action === 'delete') { const gone = new Set(ids); mutate(rows => (rows || []).filter(r => !gone.has(r.entry_id))); }
      onUpdate();
    },
  });

  // Opened, not-yet-linked sealed units, for the "link to sealed purchase" bulk
  // action — only worth fetching once selection mode is actually in use, and
  // again after a change elsewhere (a pack opened in the Sealed tab).
  const [sealedUnits, setSealedUnits] = useState([]);
  useEffect(() => {
    if (!selectMode) return;
    let cancelled = false;
    fetchJson('/api/sealed/units?opened=1&unlinked=1')
      .then(({ data }) => { if (!cancelled) setSealedUnits(Array.isArray(data?.units) ? data.units : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectMode, shownTrigger]);

  useEffect(() => {
    if (loadError) {
      console.error(loadError);
      showToast(t('collection.errLoad'));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- toast once per failure
  }, [loadError]);

  const refresh = () => { onUpdate(); fetchCollection(); };

  // Delete from a row's trash icon: one copy, or (a stacked row) one or all of
  // them, asked rather than guessed.
  const handleDelete = async (item, cardName) => {
    const members = item.member_ids || [item.entry_id];
    let ids = [item.entry_id];
    if (members.length > 1) {
      const all = window.confirm(t('stack.confirmDeleteAll', { count: members.length, name: cardName }));
      if (!all && !window.confirm(t('collection.confirmDeleteCard', { name: cardName }))) return;
      ids = all ? members : [item.entry_id];
    } else if (!window.confirm(t('collection.confirmDeleteCard', { name: cardName }))) {
      return;
    }

    // Off the grid immediately; put back if the server refuses. The toast's
    // Undo restores it from the trash and refetches.
    let refused = false;
    try {
      let data = {};
      const gone = new Set(ids);
      await optimistic(
        rows => (rows || []).filter(r => !gone.has(r.entry_id)),
        async () => {
          const response = ids.length > 1
            ? await fetch('/api/collection/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry_ids: ids, action: 'delete' }) })
            : await fetch(`/api/collection/${ids[0]}`, { method: 'DELETE' });
          if (!response.ok) { refused = true; throw new Error(`HTTP ${response.status}`); }
          data = await response.json().catch(() => ({}));
        }
      );
      showToast(ids.length > 1 ? t('stack.deletedAll', { count: ids.length, name: cardName }) : t('collection.cardRemoved', { name: cardName }), undoToast(
        data.trash_batch && { kind: 'trash', batch: data.trash_batch },
        { showToast, t, onDone: refresh }
      ));
      onUpdate();
    } catch (err) {
      console.error(err);
      showToast(t(refused ? 'collection.errDelete' : 'common.errBackend'));
    }
  };

  // The grid holds slim rows; the popup edits every field (notes, cert,
  // purchase price), so it opens on the full row, fetched by id. Opened on the
  // slim row, its edit form would start blank for those fields and save the
  // blanks back. A stacked tile keeps its own quantity, member ids and summary,
  // which are the stack's, not the one row's.
  const inspectorReq = useRef(null);
  if (!inspectorReq.current) inspectorReq.current = new LatestRequest();
  useEffect(() => () => inspectorReq.current.cancel(), []);
  const openInspector = async (item, edit) => {
    const req = inspectorReq.current.begin();
    try {
      const { data: full } = await fetchJson(`/api/collection/${item.entry_id}`, { signal: req.signal });
      if (!req.isLatest()) return;
      setInspectorCard({ ...item, ...full, quantity: item.quantity, ...(item.member_ids ? { member_ids: item.member_ids, stack: item.stack } : {}) });
      setInspectorStartEdit(edit);
    } catch (err) {
      if (isAbortError(err) || !req.isLatest()) return;
      console.error(err);
      showToast(t('collection.errOpenCard'));
    }
  };

  // Edit in place (the table view): every copy the row stands for.
  const editRow = useStableCallback(async (item, changes) => {
    try {
      const res = await fetch('/api/collection/edit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: item.member_ids || [item.entry_id], changes }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(apiErrorText(t, data, 'bulkEdit.errApply')); return; }
      const skipped = Object.entries(data.skipped || {}).map(([reason, n]) => t(`bulkEdit.skipped.${reason}`, { count: n })).join(' ');
      showToast(`${t('bulkEdit.done', { count: data.affected || 0 })}${skipped ? ` ${skipped}` : ''}`,
        undoToast(historyUndo(data), { showToast, t, onDone: refresh }));
      refresh();
    } catch (err) {
      console.error(err);
      showToast(t('bulkEdit.errApply'));
    }
  });
  const setRowQuantity = useStableCallback(async (item, quantity) => {
    try {
      // A new copy is made from the one that looks like most of the stack.
      const target = (item.stack && item.stack.dominantId) || item.entry_id;
      const res = await fetch(`/api/collection/${target}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity, stack_entry_ids: item.member_ids || [item.entry_id] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(apiErrorText(t, data, 'inspector.errUpdate')); return; }
      const undo = data.trash_batch ? { kind: 'trash', batch: data.trash_batch } : historyUndo({ history_batch: data.added_batch });
      showToast(t(data.unplaced_copies ? 'stack.addedOneUnsorted' : 'inspector.entryUpdated'), undoToast(undo, { showToast, t, onDone: refresh }));
      refresh();
    } catch (err) {
      console.error(err);
      showToast(t('inspector.errUpdateGeneric'));
    }
  });

  // Stable identities for the memoized tiles below: a toast, a filter panel
  // opening or a selection change elsewhere must not re-render every tile.
  const openEdit = useStableCallback((item) => openInspector(item, true));
  const confirmDelete = useStableCallback((item) => handleDelete(item, getCardDisplayName(item.name, item.language, item.printed_name)));

  // Tap: swallowed if a long-press just armed selection; otherwise select the
  // whole stack (in select mode, shift for every tile between) or open the popup.
  const activateCard = useStableCallback((item, event) => {
    if (longPressFired.current) { longPressFired.current = false; return; }
    if (selectMode) toggleMany(item.member_ids || [item.entry_id], displayCards.map(i => i.member_ids || [i.entry_id]), event?.shiftKey);
    else openInspector(item, false);
  });
  // −/+ on a selected stack: choose one copy fewer, or one more.
  const stepSelection = useStableCallback((item, delta) => {
    const members = item.member_ids || [item.entry_id];
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (delta > 0) {
        const one = members.find(id => !next.has(id));
        if (one != null) next.add(one);
      } else {
        const chosen = members.filter(id => next.has(id));
        if (chosen.length) next.delete(chosen[chosen.length - 1]);
      }
      return next;
    });
  });

  const handleViewStorage = (card) => {
    setInspectorCard(null);
    if (setSelectedLocationId) {
      setSelectedLocationId(card.location_id || 'unsorted');
    }
    if (setFocusEntryId) {
      setFocusEntryId(card.entry_id || card.id);
    }
    if (onNavigate) {
      onNavigate('storage');
    }
  };

  // Extract unique filter values from the loaded collection.
  const uniqueRarities = useMemo(() => Array.from(new Set(collection.map(item => item.rarity).filter(Boolean))).sort(), [collection]);
  const uniqueSets = useMemo(() => Array.from(new Set(collection.map(item => item.set_name).filter(Boolean))).sort(), [collection]);
  const uniqueTypes = useMemo(() => Array.from(new Set(collection.flatMap(item => item.types || []).filter(Boolean))).sort(), [collection]);
  const uniqueSupertypes = useMemo(() => Array.from(new Set(collection.map(item => item.supertype).filter(Boolean))).sort(), [collection]);
  const uniqueLanguages = useMemo(() => Array.from(new Set(collection.map(item => item.language).filter(Boolean))).sort(), [collection]);
  const uniqueCmcs = useMemo(
    () => Array.from(new Set(collection.map(item => item.cmc).filter(v => v !== null && v !== undefined))).sort((a, b) => a - b),
    [collection]
  );
  const sealedUnitOptions = useMemo(() => {
    const units = new Map();
    collection.forEach(item => {
      if (item.sealed_unit_id == null || units.has(item.sealed_unit_id)) return;
      const details = [item.sealed_product_store, item.sealed_product_date, item.sealed_unit_number ? t('sealed.unitLabel', { n: item.sealed_unit_number }) : null]
        .filter(Boolean);
      units.set(item.sealed_unit_id, {
        value: item.sealed_unit_id,
        label: `${item.sealed_product_name || t('sealed.otherType')}${details.length ? ` · ${details.join(' · ')}` : ''}`,
      });
    });
    return Array.from(units.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [collection, t]);
  // The finishes the printing filter offers: the chosen game's, else every game's.
  const printingOptions = useMemo(
    () => printingsFor(gameFilter ? [gameFilter] : [...new Set(collection.map(item => item.game || 'pokemon'))]),
    [gameFilter, collection]
  );

  const activeFilterCount =
    [locationFilter, rarityFilter, conditionFilter, graderFilter, printingFilter,
      setFilter, typeFilter, supertypeFilter, cmcFilter, languageFilter, tagFilter, flagFilter]
      .filter(v => v.length > 0).length
    + (gameFilter !== '' ? 1 : 0)
    + [minPriceFilter, maxPriceFilter, paidMin, paidMax, gainMin, gainMax, addedFrom, addedTo, deckFilter, minQty].filter(v => v !== '').length
    + (sealedLinkFilter.length > 0 ? 1 : 0)
    + [tradeOnly, favoriteOnly, duplicatesOnly, notCheckedOutOnly, sparesOnly].filter(Boolean).length;

  const clearAllFilters = () => {
    setSearchFilter('');
    setGameFilter('');
    setLocationFilter([]); setRarityFilter([]); setConditionFilter([]); setGraderFilter([]);
    setPrintingFilter([]); setSetFilter([]); setTypeFilter([]); setSupertypeFilter([]);
    setCmcFilter([]); setLanguageFilter([]); setTagFilter([]); setFlagFilter([]);
    setSealedLinkFilter([]);
    setMinPriceFilter(''); setMaxPriceFilter(''); setPaidMin(''); setPaidMax(''); setGainMin(''); setGainMax('');
    setAddedFrom(''); setAddedTo(''); setDeckFilter(''); setMinQty('');
    setTradeOnly(false); setFavoriteOnly(false); setDuplicatesOnly(false);
    setNotCheckedOutOnly(false); setSparesOnly(false);
  };

  // The search box takes the collection's search syntax in every game (cond:lp,
  // is:trade, tag:"Trade box", t:creature for Magic...), answered from the loaded
  // rows. Compiled once per edit, not per card; null for a plain search, which
  // keeps its name / set / number match below.
  const syntaxFilter = useMemo(() => compileCollectionFilter(searchFilter), [searchFilter]);

  // A Japanese query is matched through the English name the name dictionaries
  // map it to; they are fetched the first time one is typed.
  const namesReady = useNameDictionaries(hasJapaneseText(searchFilter));

  // "Duplicates only" (#164): counted over the whole collection, grouped the way
  // the tiles stack (by card, split by condition/printing when those are on).
  const isDuplicate = useMemo(
    () => (duplicatesOnly ? duplicateRowFilter(collection, stackOptions) : null),
    [duplicatesOnly, collection, stackOptions]
  );
  // "Spares": copies past a playset of their card (the game's deck limit), the
  // ones a collector would trade away; the best copies are kept.
  const spares = useMemo(() => (sparesOnly ? spareCopyIds(collection, playsetFor) : null), [sparesOnly, collection]);

  // Filter + sort
  const filteredCollection = useMemo(() => {
    const translatedSearch = searchFilter ? ((namesReady && translateJapaneseName(searchFilter)) || searchFilter).toLowerCase() : '';
    // The raw query is matched against the localized name as well as the
    // translated one: a Japanese Magic card is stored under its English `name`,
    // so typing 稲妻 only finds it via printed_name.
    const rawSearch = searchFilter.toLowerCase();
    const num = (v) => (v === '' || v == null ? null : parseFloat(v));
    const [pMin, pMax, gMin, gMax, qMin] = [num(paidMin), num(paidMax), num(gainMin), num(gainMax), num(minQty)];
    const result = collection.filter(item => {
      const matchesSearch = syntaxFilter ? syntaxFilter.matches(item) :
                            item.name.toLowerCase().includes(translatedSearch) ||
                            (item.printed_name || '').toLowerCase().includes(rawSearch) ||
                            (item.set_name || '').toLowerCase().includes(translatedSearch) ||
                            (item.number || '').includes(searchFilter) ||
                            (item.notes || '').toLowerCase().includes(rawSearch);
      if (!matchesSearch) return false;
      if (locationFilter.length && !locationFilter.some(f => (f === 'unassigned' ? !item.location_id : item.location_id == f))) return false;
      // "All games" still means only the games the user has chosen to see: a hidden
      // game's cards stay in the collection (and in exports) but are out of view.
      const itemGame = item.game || 'pokemon';
      if (gameFilter === '' ? !isGameEnabled(itemGame) : itemGame !== gameFilter) return false;
      if (rarityFilter.length && !rarityFilter.includes(item.rarity)) return false;
      if (conditionFilter.length && !conditionFilter.includes(item.condition)) return false;
      if (printingFilter.length && !printingFilter.includes(item.printing)) return false;
      if (setFilter.length && !setFilter.includes(item.set_name)) return false;
      if (typeFilter.length && !typeFilter.some(type => (item.types || []).includes(type))) return false;
      if (supertypeFilter.length && !supertypeFilter.includes(item.supertype)) return false;
      if (cmcFilter.length && !cmcFilter.includes(String(item.cmc))) return false;
      if (languageFilter.length && !languageFilter.includes(item.language)) return false;
      if (tagFilter.length && !tagFilter.some(id => (item.tag_ids || []).includes(id))) return false;
      if (flagFilter.length && !flagFilter.some(flag => Number(item[flag]))) return false;
      if (sealedLinkFilter.length && !(item.sealed_unit_id == null
        ? sealedLinkFilter.includes('__unlinked')
        : sealedLinkFilter.includes(item.sealed_unit_id))) return false;
      if (favoriteOnly && item.favorite !== 1) return false;
      if (isDuplicate && !isDuplicate(item)) return false;
      if (spares && !spares.has(item.entry_id)) return false;
      // Rows written before grading existed have a NULL grader, which means raw —
      // so the comparison defaults rather than treating NULL as its own category.
      const itemGrader = item.grader || 'Raw';
      if (graderFilter.length && !graderFilter.some(f => (f === '__graded' ? itemGrader !== 'Raw' : itemGrader === f))) return false;
      const price = item.price_trend || 0;
      if (minPriceFilter !== '' && price < parseFloat(minPriceFilter)) return false;
      if (maxPriceFilter !== '' && price > parseFloat(maxPriceFilter)) return false;
      const paid = Number(item.purchase_price) || 0;
      if (pMin != null && paid < pMin) return false;
      if (pMax != null && paid > pMax) return false;
      if (gMin != null || gMax != null) {
        const gain = gainOf(item);
        if (gain == null || (gMin != null && gain < gMin) || (gMax != null && gain > gMax)) return false;
      }
      const day = String(item.added_at || '').slice(0, 10);
      if (addedFrom && day < addedFrom) return false;
      if (addedTo && day > addedTo) return false;
      if (deckFilter === 'in' && !(item.deck_count > 0)) return false;
      if (deckFilter === 'none' && item.deck_count > 0) return false;
      if (qMin != null && item.stack_count < qMin) return false;
      if (notCheckedOutOnly && (item.checked_out_qty || 0) !== 0) return false;
      return true;
    });

    if (CUSTOM_SORTS[sortBy]) {
      result.sort(CUSTOM_SORTS[sortBy]);
    } else {
      sortCardsByOrder(result, SORT_CRITERIA[sortBy] || SORT_CRITERIA['added-newest'], undefined, setsList);
    }
    return result;
  }, [collection, searchFilter, syntaxFilter, gameFilter, locationFilter, rarityFilter, conditionFilter, printingFilter, setFilter,
    typeFilter, supertypeFilter, cmcFilter, languageFilter, tagFilter, flagFilter, sealedLinkFilter, favoriteOnly, isDuplicate, spares,
    graderFilter, minPriceFilter, maxPriceFilter, paidMin, paidMax, gainMin, gainMax, addedFrom, addedTo, deckFilter, minQty,
    notCheckedOutOnly, sortBy, setsList, namesReady]);

  // Group duplicate cards if stack option is active. Each tile keeps the ids of
  // the rows it stands for and what they are (finishes, conditions), which is
  // what the popup and the selection work on. Select mode keeps the stacks: a
  // tap chooses the whole stack, and −/+ on it chooses fewer.
  const processedCollection = useMemo(
    () => (stackCards ? stackCollectionRows(filteredCollection, stackOptions) : filteredCollection),
    [filteredCollection, stackCards, stackOptions]
  );
  const displayCards = useMemo(
    () => (viewMode === 'table' && tableSort ? sortRows(processedCollection, tableSort) : processedCollection),
    [processedCollection, viewMode, tableSort]
  );
  membersRef.current = useMemo(() => new Map(displayCards.map(item => [item.entry_id, item.member_ids || [item.entry_id]])), [displayCards]);

  // Summed per currency and converted into the display currency; a Cardmarket
  // euro and a TCGplayer dollar are never added as they stand.
  const { fx, currency: displayCurrency } = useFx();
  const totalValue = useMemo(
    () => totalPrices(
      filteredCollection.map(item => ({ amount: (item.price_trend || 0) * (item.quantity || 1), currency: item.price_currency })),
      displayCurrency, fx
    ),
    [filteredCollection, displayCurrency, fx]
  );

  // The selected copies, as the grid holds them, for the Edit dialog.
  const selectedRows = useMemo(
    () => (bulkEditing ? filteredCollection.filter(item => selectedIds.has(item.entry_id)) : []),
    [bulkEditing, filteredCollection, selectedIds]
  );

  // How many of a tile's copies are selected, for its badge.
  const selectedCountOf = (item) => (item.member_ids || [item.entry_id]).reduce((n, id) => n + (selectedIds.has(id) ? 1 : 0), 0);

  // Stable across renders unless the selection or select mode changes, and the
  // memoized tiles then re-render only where their selected count actually changed.
  const renderTile = useCallback((item) => (
    <CollectionTile
      key={item.entry_id}
      item={item}
      selectedCount={selectedCountOf(item)}
      selectMode={selectMode}
      onActivate={activateCard}
      onStep={stepSelection}
      pressHandlers={pressHandlers}
      tagColors={(item.tag_ids || []).map(id => tagById.get(id)?.color).filter(Boolean).join(',') || null}
      t={t}
    />
  // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedCountOf reads selectedIds, listed
  ), [selectedIds, selectMode, activateCard, stepSelection, pressHandlers, tagById, t]);
  const renderRow = useCallback((item) => (
    <CollectionRow
      key={item.entry_id}
      item={item}
      selectedCount={selectedCountOf(item)}
      selectMode={selectMode}
      onActivate={activateCard}
      onEdit={openEdit}
      onDelete={confirmDelete}
      pressHandlers={pressHandlers}
      t={t}
    />
  // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedCountOf reads selectedIds, listed
  ), [selectedIds, selectMode, activateCard, openEdit, confirmDelete, pressHandlers, t]);

  // Click a table heading: ascending, then descending, then back to Sort By.
  const sortTable = (key) => setTableSort(prev => (!prev || prev.key !== key ? { key, dir: 'asc' } : prev.dir === 'asc' ? { key, dir: 'desc' } : null));

  const subTabs = (
    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
      <button
        className={`btn ${subTab === 'collection' ? 'btn-primary' : 'btn-secondary'}`}
        onClick={() => setSubTab('collection')}
        style={{ fontSize: '0.85rem', padding: '0.45rem 1.25rem', borderRadius: 'var(--radius-sm)' }}
      >
        {t('nav.collection')}
      </button>
      <button
        className={`btn ${subTab === 'wishlist' ? 'btn-primary' : 'btn-secondary'}`}
        onClick={() => { exitSelectMode(); setSubTab('wishlist'); }}
        style={{ fontSize: '0.85rem', padding: '0.45rem 1.25rem', borderRadius: 'var(--radius-sm)' }}
      >
        {t('collection.wishlist')}
      </button>
    </div>
  );
  const headerStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem', flexWrap: 'wrap', gap: '0.75rem' };

  // The wanted cards: the default Wishlist, drawn by the Lists view's detail.
  if (subTab === 'wishlist') {
    return (
      <div>
        <div style={headerStyle}>{subTabs}</div>
        <WishlistTab active={active} statsTrigger={shownTrigger} showToast={showToast} onUpdate={refresh} />
      </div>
    );
  }

  const checkbox = (id, checked, onChange, label, color) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
      <input type="checkbox" id={id} checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: '14px', height: '14px', cursor: 'pointer' }} />
      <label htmlFor={id} style={{ cursor: 'pointer', margin: 0, fontSize: '0.75rem', color: color || 'var(--text-secondary)', fontWeight: 600 }}>{label}</label>
    </div>
  );

  return (
    <div>
      {/* Header: sub-tabs + selection hint + view toggle */}
      <div style={headerStyle}>
        {subTabs}

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => setShowTagManager(true)}
            style={{ fontSize: '0.8rem', padding: '0.4rem 0.9rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <Tags size={14} /> {t('tags.title')}
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => setShowTrash(true)}
            style={{ fontSize: '0.8rem', padding: '0.4rem 0.9rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
          >
            <Trash2 size={14} />
            {t('trash.open')}
          </button>
          {/* Multi-select toggle (long-press cards is the primary path) */}
          <button
            className={`btn ${selectMode ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
            style={{ fontSize: '0.8rem', padding: '0.4rem 0.9rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            title={t('collection.selectHint')}
          >
            <MousePointerClick size={14} />
            {t(selectMode ? 'bulk.done' : 'collection.select')}
          </button>

          <ViewToggle value={viewMode} onChange={setViewMode} options={[
            { value: 'gallery', label: t('collection.galleryView'), icon: LayoutGrid },
            { value: 'list', label: t('collection.listView'), icon: List },
            { value: 'table', label: t('collection.tableView'), icon: Table2 },
          ]} />
        </div>
      </div>

      {/* Filter Panel */}
      <div className="glass-panel" style={{ marginBottom: '1.5rem', padding: '1rem 1.25rem' }}>
        {/* Always-visible top bar: search + sort + filters toggle */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2.5fr) minmax(150px, 1fr) auto', gap: '0.75rem', alignItems: 'flex-end' }}>
          <Field label={t('collection.searchLabel')}>
            <div style={{ position: 'relative' }}>
              <input
                type="text"
                className="input-control"
                placeholder={t('collection.searchPlaceholder')}
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                style={{ width: '100%', paddingLeft: '2.5rem' }}
              />
              <Search size={16} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            </div>
          </Field>

          <Field label={t('collection.sortBy')}>
            <select className="select-control" value={sortBy} onChange={(e) => { setSortBy(e.target.value); setTableSort(null); }}>
              {SORT_KEYS.map(key => <option key={key} value={key}>{t(`collection.sort.${key}`)}</option>)}
            </select>
          </Field>

          <button
            className={`btn ${showFilters ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setShowFilters(s => !s)}
            style={{ padding: '0.5rem 0.9rem', height: '40px', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' }}
          >
            <SlidersHorizontal size={15} />
            {t('collection.filters')}
            {activeFilterCount > 0 && (
              <span style={{ background: 'var(--accent-red)', color: 'var(--text-strong)', fontSize: '0.65rem', fontWeight: 900, borderRadius: '999px', padding: '1px 7px', minWidth: '18px', textAlign: 'center' }}>
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Under the whole bar, so the search field keeps its height in the row. */}
        {syntaxFilter?.error && (
          <div role="alert" style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: 'var(--accent-red)' }}>
            {syntaxErrorText(t, syntaxFilter.error)}
          </div>
        )}
        <div style={{ marginTop: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <ScryfallSyntaxHelp context="collection" game={gameFilter} />
          <SavedViews current={viewConfig} onApply={applyView} showToast={showToast} />
        </div>

        {showFilters && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border-glass)' }}>
            {/* Selector filters grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '0.75rem' }}>
              {/* Nothing to filter when only one game is shown. */}
              {showGamePicker() && (
                <Field label={t('collection.fGame')}>
                  <select className="select-control" value={gameFilter} onChange={(e) => setGameFilter(e.target.value)}>
                    <option value="">{t('collection.allGames')}</option>
                    {gameOptions().map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
                  </select>
                </Field>
              )}

              <Field label={t('collection.fLocation')}>
                <MultiSelectDropdown label={t('collection.fLocation')} allLabel={t('collection.allLocations')} value={locationFilter} onChange={setLocationFilter}
                  options={[{ value: 'unassigned', label: t('bulk.unassignedPile') }, ...locations.map(loc => ({ value: loc.id, label: loc.name }))]} />
              </Field>

              <Field label={t('tags.title')}>
                <MultiSelectDropdown label={t('tags.title')} allLabel={t('collection.allTags')} value={tagFilter} onChange={setTagFilter}
                  options={tags.map(tag => ({ value: tag.id, label: tag.name }))} />
              </Field>

              <Field label={t('collection.fSealedLink')}>
                <MultiSelectDropdown label={t('collection.fSealedLink')} allLabel={t('collection.allSealedLinks')} value={sealedLinkFilter} onChange={setSealedLinkFilter}
                  options={[{ value: '__unlinked', label: t('collection.notLinkedToSealed') }, ...sealedUnitOptions]} />
              </Field>

              <Field label={t('collection.fSet')}>
                <MultiSelectDropdown label={t('collection.fSet')} allLabel={t('collection.allSets')} value={setFilter} onChange={setSetFilter}
                  options={uniqueSets.map(s => ({ value: s, label: s }))} />
              </Field>

              <Field label={t('collection.fSupertype')}>
                <MultiSelectDropdown label={t('collection.fSupertype')} allLabel={t('collection.allSupertypes')} value={supertypeFilter} onChange={setSupertypeFilter}
                  options={uniqueSupertypes.map(s => ({ value: s, label: s }))} />
              </Field>

              <Field label={t('collection.fType')}>
                <MultiSelectDropdown label={t('collection.fType')} allLabel={t('collection.allTypes')} value={typeFilter} onChange={setTypeFilter}
                  options={uniqueTypes.map(type => ({ value: type, label: type }))} />
              </Field>

              <Field label={t('collection.fRarity')}>
                <MultiSelectDropdown label={t('collection.fRarity')} allLabel={t('collection.allRarities')} value={rarityFilter} onChange={setRarityFilter}
                  options={uniqueRarities.map(r => ({ value: r, label: r }))} />
              </Field>

              <Field label={t('card.condition')}>
                <MultiSelectDropdown label={t('card.condition')} allLabel={t('collection.allConditions')} value={conditionFilter} onChange={setConditionFilter}
                  options={CONDITIONS.map(c => ({ value: c, label: conditionLabel(t, c) }))} />
              </Field>

              <Field label={t('card.printing')}>
                <MultiSelectDropdown label={t('card.printing')} allLabel={t('collection.allPrintings')} value={printingFilter} onChange={setPrintingFilter}
                  options={printingOptions.map(p => ({ value: p.value, label: printingLabel(t, p.value, gameFilter || undefined) }))} />
              </Field>

              {/* 'Any graded' earns its own entry above the per-company options:
                  "show me my slabs" is the question people actually ask, and
                  answering it otherwise means selecting each grader in turn. */}
              <Field label={t('card.grader')}>
                <MultiSelectDropdown label={t('card.grader')} allLabel={t('collection.allGraders')} value={graderFilter} onChange={setGraderFilter}
                  options={[{ value: '__graded', label: t('collection.anyGraded') }, ...GRADERS.map(g => ({ value: g, label: g === 'Raw' ? t('card.graderRaw') : g }))]} />
              </Field>

              <Field label={t('copyFlag.group')}>
                <MultiSelectDropdown label={t('copyFlag.group')} allLabel={t('collection.anyMarks')} value={flagFilter} onChange={setFlagFilter}
                  options={COPY_FLAGS.map(f => ({ value: f, label: t(`copyFlag.${f}`) }))} />
              </Field>

              {uniqueCmcs.length > 0 && (
                <Field label={t('collection.fManaValue')}>
                  <MultiSelectDropdown label={t('collection.fManaValue')} allLabel={t('collection.allManaValues')} value={cmcFilter} onChange={setCmcFilter}
                    options={uniqueCmcs.map(c => ({ value: String(c), label: String(c) }))} />
                </Field>
              )}

              <Field label={t('card.language')}>
                <MultiSelectDropdown label={t('card.language')} allLabel={t('collection.allLanguages')} value={languageFilter} onChange={setLanguageFilter}
                  options={uniqueLanguages.map(l => ({ value: l, label: l }))} />
              </Field>

              <Field label={t('collection.fDecks')}>
                <select className="select-control" value={deckFilter} onChange={(e) => setDeckFilter(e.target.value)}>
                  <option value="">{t('collection.deckAny')}</option>
                  <option value="in">{t('collection.deckIn')}</option>
                  <option value="none">{t('collection.deckNone')}</option>
                </select>
              </Field>

              <Field label={t('collection.fMinPrice')}>
                <input type="number" className="input-control" placeholder={t('collection.minPricePlaceholder')} value={minPriceFilter} onChange={(e) => setMinPriceFilter(e.target.value)} />
              </Field>
              <Field label={t('collection.fMaxPrice')}>
                <input type="number" className="input-control" placeholder={t('collection.maxPricePlaceholder')} value={maxPriceFilter} onChange={(e) => setMaxPriceFilter(e.target.value)} />
              </Field>
              <Field label={t('collection.fPaidMin')}>
                <input type="number" min="0" className="input-control" value={paidMin} onChange={(e) => setPaidMin(e.target.value)} />
              </Field>
              <Field label={t('collection.fPaidMax')}>
                <input type="number" min="0" className="input-control" value={paidMax} onChange={(e) => setPaidMax(e.target.value)} />
              </Field>
              <Field label={t('collection.fGainMin')}>
                <input type="number" className="input-control" value={gainMin} onChange={(e) => setGainMin(e.target.value)} />
              </Field>
              <Field label={t('collection.fGainMax')}>
                <input type="number" className="input-control" value={gainMax} onChange={(e) => setGainMax(e.target.value)} />
              </Field>
              <Field label={t('collection.fAddedFrom')}>
                <input type="date" className="input-control" value={addedFrom} onChange={(e) => setAddedFrom(e.target.value)} />
              </Field>
              <Field label={t('collection.fAddedTo')}>
                <input type="date" className="input-control" value={addedTo} onChange={(e) => setAddedTo(e.target.value)} />
              </Field>
              <Field label={t('collection.fMinQty')}>
                <input type="number" min="1" className="input-control" value={minQty} onChange={(e) => setMinQty(e.target.value)} />
              </Field>
            </div>

            {/* Options row: stacking + trade + clear */}
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--border-glass)', paddingTop: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input type="checkbox" id="stackCardsOpt" checked={stackCards} onChange={(e) => setStackCards(e.target.checked)} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                <label htmlFor="stackCardsOpt" style={{ cursor: 'pointer', margin: 0, fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-strong)' }}>
                  {t('collection.stackDuplicates')}
                </label>
              </div>
              {stackCards && checkbox('stackByConditionOpt', stackByCondition, setStackByCondition, t('collection.splitByCondition'))}
              {stackCards && checkbox('stackByPrintingOpt', stackByPrinting, setStackByPrinting, t('collection.splitByPrinting'))}
              {checkbox('tradeOnlyOpt', tradeOnly, setTradeOnly, t('collection.tradeOnly'), 'var(--accent-yellow)')}
              {checkbox('favoriteOnlyOpt', favoriteOnly, setFavoriteOnly, t('collection.favoritesOnly'), '#facc15')}
              <span title={t('collection.duplicatesOnlyHint')}>{checkbox('duplicatesOnlyOpt', duplicatesOnly, setDuplicatesOnly, t('collection.duplicatesOnly'))}</span>
              <span title={t('collection.sparesOnlyHint')}>{checkbox('sparesOnlyOpt', sparesOnly, setSparesOnly, t('collection.sparesOnly'))}</span>
              {checkbox('notCheckedOutOpt', notCheckedOutOnly, setNotCheckedOutOnly, t('collection.notInCheckedOutDeck'))}

              {activeFilterCount > 0 && (
                <button className="btn btn-secondary" onClick={clearAllFilters} style={{ marginLeft: 'auto', fontSize: '0.72rem', padding: '0.3rem 0.7rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <X size={13} /> {t('collection.clearFilters')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Result summary bar */}
      {!loading && !selectMode && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', fontSize: '0.78rem', color: 'var(--text-secondary)', flexWrap: 'wrap', gap: '0.5rem' }}>
          <span><strong style={{ color: 'var(--text-strong)' }}>{displayCards.length}</strong> {t('collection.cardUnit', { count: displayCards.length })}{refreshing ? ` · ${t('collection.loadingMore')}` : ''}</span>
          <span>{t('collection.totalValue')} <strong
            style={{ color: 'var(--accent-yellow)' }}
            title={totalValue.converted
              ? `${t('fx.convertedTotal', { currency: totalValue.currency, date: totalValue.date })} · ${t('fx.subtotals', { list: totalValue.subtotals.map(x => priceText(x.amount, x.currency)).join(' · ') })}`
              : undefined}
          >
            {totalValue.total != null
              ? priceText(totalValue.total, totalValue.currency)
              : totalValue.subtotals.map(x => priceText(x.amount, x.currency)).join(' + ')}
          </strong></span>
          {/* Every copy behind the rows on screen, after search and filters. */}
          <ExportShownButton entryIds={() => filteredCollection.map(i => i.entry_id)} showToast={showToast} disabled={refreshing} />
        </div>
      )}

      {/* Bulk action bar */}
      {selectMode && (
        <SelectionBar
          count={selectedIds.size}
          total={filteredCollection.length}
          onSelectAll={() => setSelectedIds(new Set(filteredCollection.map(i => i.entry_id)))}
          onClear={clearSelection}
          onDone={exitSelectMode}
          selectExtras={(
            <button type="button" className="btn btn-secondary" style={barButton} title={t('collection.sparesOnlyHint')}
              onClick={() => {
                const spareIds = spareCopyIds(collection, playsetFor);
                setSelectedIds(new Set(filteredCollection.filter(i => spareIds.has(i.entry_id)).map(i => i.entry_id)));
              }}>
              {t('bulk.selectSpares')}
            </button>
          )}
        >
          <BarDivider />
          <button className="btn btn-primary" style={barButton} disabled={!selectedIds.size} onClick={() => setBulkEditing(true)}>{t('bulk.edit')}</button>
          <button className="btn btn-secondary" style={barButton} disabled={!selectedIds.size} onClick={() => setBulkSelling(true)}>{t('sale.sell')}</button>
          <button className="btn btn-danger" style={barButton} disabled={!selectedIds.size} onClick={() => runBulk('delete', null, t('bulk.confirmDelete', { count: selectedIds.size }))}>{t('bulk.delete')}</button>
          <button className="btn btn-secondary" style={barButton} disabled={!selectedIds.size} onClick={() => runBulk('trade', null)}>{t('bulk.markTrade')}</button>
          <button className="btn btn-secondary" style={barButton} disabled={!selectedIds.size} onClick={() => runBulk('untrade', null)}>{t('bulk.untrade')}</button>
          {/* Wants the cards and leaves the copies where they are. */}
          <AddSelectedToWishlist
            cardIds={() => filteredCollection.filter(i => selectedIds.has(i.entry_id)).map(i => i.card_id)}
            showToast={showToast}
            disabled={!selectedIds.size}
            style={barButton}
          />
          <BarDivider />
          <select className="select-control" value={bulkMoveTarget} onChange={(e) => setBulkMoveTarget(e.target.value)} style={barSelect}>
            <option value="">{t('bulk.moveToContainer')}</option>
            <option value="unassign">{t('bulk.unassignedPile')}</option>
            {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <button className="btn btn-primary" style={barButton} disabled={!bulkMoveTarget || !selectedIds.size} onClick={() => runBulk('move', bulkMoveTarget === 'unassign' ? null : bulkMoveTarget)}>{t('bulk.applyMove')}</button>
          <BarDivider />
          <PackPriceSplitter
            entryIds={Array.from(selectedIds)}
            showToast={showToast}
            onApplied={() => { clearSelection(); refresh(); }}
          />
          <select className="select-control" value="" disabled={!selectedIds.size || !sealedUnits.length}
            onChange={(e) => { if (e.target.value) runBulk('set_sealed_unit', e.target.value); e.target.value = ''; }}
            style={{ ...barSelect, maxWidth: '180px' }}>
            <option value="">{t('bulk.linkSealedUnit')}</option>
            {sealedUnits.map(u => (
              <option key={u.id} value={u.id}>
                {u.product_name}{u.store ? ` · ${u.store}` : ''}{u.unit_price != null ? ` · $${Number(u.unit_price).toFixed(2)}` : ''}
                {u.expected_cards != null ? ` · ${t('sealed.linkedOfExpected', { linked: u.linked_cards, expected: u.expected_cards })}` : ''}
              </option>
            ))}
          </select>
          <BarDivider />
          <AddToDeckSelect
            onAdd={(id) => runBulk('add_to_deck', id)}
            disabled={!selectedIds.size}
            style={{ ...barSelect, maxWidth: '160px' }}
          />
          <AddToListSelect
            cardIds={() => filteredCollection.filter(i => selectedIds.has(i.entry_id)).map(i => i.card_id)}
            game={gameFilter || undefined}
            showToast={showToast}
            disabled={!selectedIds.size}
            style={{ ...barSelect, maxWidth: '160px' }}
          />
        </SelectionBar>
      )}

      {loading ? (
        <div className="spinner"></div>
      ) : displayCards.length === 0 ? (
        <div className="glass-panel" style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '3rem 1.5rem' }}>
          <p>{t('collection.noMatches')} {t(activeFilterCount > 0 ? 'collection.noMatchesFiltered' : 'collection.noMatchesEmpty')}</p>
        </div>
      ) : viewMode === 'gallery' ? (
        /* Visual Cards Grid Gallery View: only the rows near the viewport are mounted. */
        <VirtualGrid items={displayCards} renderItem={renderTile} className="card-grid" />
      ) : viewMode === 'table' ? (
        <CollectionTable
          rows={displayCards}
          columns={columns}
          onColumns={(next) => setColumns(readColumns(next))}
          sort={tableSort}
          onSort={sortTable}
          selectMode={selectMode}
          selectedIds={selectedIds}
          onActivate={activateCard}
          onEdit={editRow}
          onQuantity={setRowQuantity}
          pressHandlers={pressHandlers}
          tagById={tagById}
        />
      ) : (
        /* Traditional List Table View */
        <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ overflowY: 'auto' }}>
            <table className="collection-table" style={{ minWidth: 0 }}>
              <thead>
                <tr>
                  <th>{t('collection.colCard')}</th>
                  <th style={{ width: '70px', textAlign: 'right' }}>{t('collection.colQtyValue')}</th>
                </tr>
              </thead>
              <VirtualGrid items={displayCards} renderItem={renderRow} as="tbody" spacer="rows" spacerColSpan={2} />
            </table>
          </div>
        </div>
      )}

      {/* Card Detail Inspector Modal (Private Authorized View) */}
      <CardInspectorModal
        card={inspectorCard}
        startInEdit={inspectorStartEdit}
        onClose={() => { setInspectorCard(null); setInspectorStartEdit(false); }}
        onUpdate={() => { onUpdate(); fetchCollection(); }}
        showToast={showToast}
        onViewStorage={handleViewStorage}
        onProposeTrade={onProposeTrade}
        onViewTrade={onViewTrade}
      />

      {bulkEditing && (
        <BulkEditDialog
          rows={selectedRows}
          locations={locations}
          tags={tags}
          onCreateTag={createTag}
          showToast={showToast}
          onClose={() => setBulkEditing(false)}
          onApplied={(result) => { if (!result || !result.undone) clearSelection(); refresh(); reloadTags(); }}
        />
      )}

      {bulkSelling && (
        <SellCopiesDialog
          entryIds={[...selectedIds]}
          showToast={showToast}
          onClose={() => setBulkSelling(false)}
          onDone={(result) => { if (!result || !result.undone) clearSelection(); refresh(); }}
        />
      )}

      {showTagManager && (
        <TagManager tags={tags} showToast={showToast} onChanged={() => { reloadTags(); fetchCollection(); }} onClose={() => setShowTagManager(false)} />
      )}

      {showTrash && (
        <TrashModal
          onClose={() => setShowTrash(false)}
          onRestored={refresh}
          showToast={showToast}
        />
      )}
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(CollectionList);
