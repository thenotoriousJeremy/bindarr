import { Suspense, useState, useEffect, useMemo, useCallback, memo } from 'react';
import { Search, Trophy, Compass, Library, ShieldAlert, X, MapPin, ListFilter } from 'lucide-react';
import Logo from './Logo';
import RiotNotice from './RiotNotice';
import Price from './Price';
import { useFx } from '../utils/useFx';
import { useApi } from '../utils/useApi';
import { fetchJson } from '../utils/request';
import { PRINTINGS, conditionLabel, printingLabel } from '../utils/cardOptions';
import { getFoilOverlayClass, getPrintingBadgeLabel, getPrintingBadgeStyle } from '../utils/cardPrinting';
import Modal from './Modal';
import VirtualGrid from './VirtualGrid';
import { sortCardsByOrder } from '../utils/cardSort';
import { showsWorth } from '../utils/games';
import { displayName, langLabel, translatedName } from '../utils/languages';
import { useNameDictionaries } from '../utils/useNameDictionaries';
import { mergeAlike, stackCollectionRows } from '../utils/stackTiles';
import CardImage from './CardImage';
import { useT } from '../utils/i18n';
import { onActivateKey } from '../utils/a11y';
import { apiErrorText } from '../utils/apiError';
import { lazyNamed } from '../utils/lazyWithReload';
import { CHART_PALETTE, typeChartColor } from '../utils/dashboardColors';
import ChartFallback from './charts/ChartFallback';

// The plots are code-split (charts/SharedCharts), so a visitor sees the numbers
// and cards without waiting for recharts.
const sharedCharts = () => import('./charts/SharedCharts');
const SharedSetBars = lazyNamed(sharedCharts, 'SharedSetBars');
const SharedDonut = lazyNamed(sharedCharts, 'SharedDonut');

// Same Sort By options as the owner's collection view (CopyList), minus
// the owner-only 'favorite'/'added' notions. 'qty-desc' isn't a card-order
// scheme so it's handled separately below.
const SORT_CRITERIA = {
  'added-newest': [{ by: 'added_at', dir: 'desc' }, { by: 'entry_id', dir: 'desc' }],
  'name-asc': [{ by: 'name', dir: 'asc' }],
  'name-desc': [{ by: 'name', dir: 'desc' }],
  'set-asc': [{ by: 'set', dir: 'asc' }, { by: 'number', dir: 'asc' }],
  'number-asc': [{ by: 'number', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'rarity-desc': [{ by: 'rarity', dir: 'desc' }, { by: 'name', dir: 'asc' }],
  'rarity-asc': [{ by: 'rarity', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'type-asc': [{ by: 'type', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'color-asc': [{ by: 'color', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'language-asc': [{ by: 'language', dir: 'asc' }, { by: 'name', dir: 'asc' }],
};

// Where the owner keeps a card, when they share that. A wanted card is kept nowhere: it
// has no `location` at all, while a card in no binder or box has null.
const keptIn = (t, card, shared) => (shared && card.location !== undefined ? card.location || t('cards.unsorted') : '');

// One card of the public grid. Memoized, with props that are the row itself or
// stable, so a scroll mounting new rows (VirtualGrid) or a keystroke in the
// search leaves the tiles already on screen alone.
const SharedTile = memo(function SharedTile({ card, shareLocations, onOpen, t }) {
  useNameDictionaries(); // drawn again when the names in other languages arrive
  const rarity = (card.rarity || '').toLowerCase();
  const isUltra = rarity.includes('rare') || rarity.includes('secret') || rarity.includes('promo') || rarity.includes('ultra');
  return (
    <div className="tcg-card tilt-card-wrapper" role="button" tabIndex={0} onClick={() => onOpen(card)} onKeyDown={onActivateKey(() => onOpen(card))}>
      <div className={`tcg-card-inner ${isUltra ? 'rarity-glow-ultra' : ''}`}>
        <CardImage card={card} className="tcg-card-image" loading="lazy" />
        {getFoilOverlayClass(card.printing) && (
          <div className={getFoilOverlayClass(card.printing)} style={{ borderRadius: 'var(--radius-sm)' }} />
        )}
        {getPrintingBadgeLabel(card.printing, t) && (
          <span style={{ position: 'absolute', top: '6px', left: '6px', fontSize: '0.6rem', fontWeight: 800, padding: '2px 5px', borderRadius: '3px', zIndex: 6, ...getPrintingBadgeStyle(card.printing) }}>
            {getPrintingBadgeLabel(card.printing, t)}
          </span>
        )}
        {card.quantity > 1 && (
          <div className="tcg-card-quantity-tag">&times;{card.quantity}</div>
        )}
      </div>
      <div className="tcg-card-info">
        <div className="tcg-card-name">{displayName(card)}</div>
        <div className="tcg-card-meta">
          <span style={{ fontSize: '0.7rem' }}>{card.set_name} · #{card.number}</span>
          {showsWorth(card.game, card.price_trend) && <span className="tcg-card-price"><Price value={card.price_trend} currency={card.price_currency} /></span>}
        </div>
        {keptIn(t, card, shareLocations) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
            <MapPin size={11} /> {keptIn(t, card, shareLocations)}
          </div>
        )}
      </div>
    </div>
  );
});

const listInAddress = () => new URLSearchParams(window.location.search).get('list') || 'collection';

function SharedCollection({ shareToken }) {
  const { t } = useT();
  const { show } = useFx();
  // A tag the owner shared (?list=tag&tag=<id>): their copies carrying it.
  const [tagId] = useState(() => new URLSearchParams(window.location.search).get('tag'));

  const [listType, setListType] = useState(listInAddress);

  const [searchFilter, setSearchFilter] = useState('');
  const [rarityFilter, setRarityFilter] = useState('');
  const [printingFilter, setPrintingFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [sortBy, setSortBy] = useState('added-newest');
  const [showFilters, setShowFilters] = useState(false);

  // Stacking state (default to stacked)
  const [stackCards, setStackCards] = useState(true);
  const [stackByCondition, setStackByCondition] = useState(false);
  const [stackByPrinting, setStackByPrinting] = useState(false);

  const [activeCard, setActiveCard] = useState(null);

  // Back and Forward change the list too.
  useEffect(() => {
    const read = () => setListType(listInAddress());
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);

  // Latest wins, and an answer says which list it is, so one tab never shows another's cards.
  const tagQuery = listType === 'tag' && tagId ? `&tag=${encodeURIComponent(tagId)}` : '';
  const url = `/api/shared/${shareToken}?list=${encodeURIComponent(listType)}${tagQuery}`;
  const { data: answer, error } = useApi(url, async ({ signal }) => ({ url, body: (await fetchJson(url, { signal })).data }));
  const data = answer?.url === url ? answer.body : undefined;
  // The tag's name stays on its tab while another list is shown.
  const [tagName, setTagName] = useState(null);
  if (data?.tag && data.tag.name !== tagName) setTagName(data.tag.name);

  const collection = useMemo(() => data?.collection || [], [data]);
  const shareLocations = data?.shareLocations;

  const uniqueRarities = useMemo(() => Array.from(new Set(collection.map(c => c.rarity).filter(Boolean))), [collection]);
  const uniqueTypes = useMemo(
    () => Array.from(new Set(collection.flatMap(c => c.types || []))).sort(),
    [collection]
  );

  // Prices are quoted in more than one currency, so they are compared as shown.
  const worth = useCallback((card) => show(card.price_trend, card.price_currency).amount, [show]);

  // Copies alike are one card of the list, as on Home.
  const topValuable = useMemo(
    () => stackCollectionRows([...collection].sort((a, b) => worth(b) - worth(a)), { byCondition: true, byPrinting: true }).slice(0, 5),
    [collection, worth]
  );

  const filteredCollection = useMemo(() => {
    const q = searchFilter.toLowerCase();
    const result = collection.filter(item => {
      const matchesSearch = item.name.toLowerCase().includes(q) ||
        (item.set_name || '').toLowerCase().includes(q) ||
        (item.number || '').includes(searchFilter);
      const matchesRarity = !rarityFilter || item.rarity === rarityFilter;
      const matchesPrinting = !printingFilter || item.printing === printingFilter;
      const matchesType = !typeFilter || (item.types || []).includes(typeFilter);
      return matchesSearch && matchesRarity && matchesPrinting && matchesType;
    });
    if (sortBy === 'qty-desc') return result.sort((a, b) => (b.quantity || 0) - (a.quantity || 0));
    if (sortBy === 'price-desc') return result.sort((a, b) => worth(b) - worth(a));
    if (sortBy === 'price-asc') return result.sort((a, b) => worth(a) - worth(b));
    return sortCardsByOrder(result, SORT_CRITERIA[sortBy] || SORT_CRITERIA['added-newest']);
  }, [collection, searchFilter, rarityFilter, printingFilter, typeFilter, sortBy, worth]);

  // Group duplicate cards if stack option is active (default true)
  const processedCollection = useMemo(() => {
    if (!stackCards) return filteredCollection;

    return mergeAlike(filteredCollection, { byCondition: stackByCondition, byPrinting: stackByPrinting, mostFirst: sortBy === 'qty-desc' });
  }, [filteredCollection, stackCards, stackByCondition, stackByPrinting, sortBy]);

  // The grid draws only the rows near the viewport (VirtualGrid): a public
  // collection of thousands of cards was rendered whole, image tags and all.
  const renderTile = useCallback((card) => (
    <SharedTile key={card.entry_id} card={card} shareLocations={shareLocations} onOpen={setActiveCard} t={t} />
  ), [shareLocations, t]);

  if (error && !data) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '80vh', padding: '1rem' }}>
        <div className="glass-panel" style={{ textAlign: 'center', maxWidth: '400px', width: '100%', padding: '2.5rem 1.5rem', border: '1px solid rgba(255, 71, 71, 0.2)' }}>
          <ShieldAlert size={48} style={{ color: 'var(--accent-red)', marginBottom: '1rem' }} />
          <h2 style={{ color: 'var(--text-strong)', fontSize: '1.25rem', marginBottom: '0.5rem' }}>{t('shared.unavailable')}</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{apiErrorText(t, error.body, 'shared.errLoad')}</p>
          <a href="/" style={{
            display: 'inline-block', marginTop: '1.5rem', padding: '0.5rem 1.5rem',
            backgroundColor: 'var(--accent-blue)', color: 'var(--on-blue)',
            textDecoration: 'none', fontWeight: 700, borderRadius: 'var(--radius-sm)', boxShadow: 'var(--shadow-accent)'
          }}>
            {t('shared.goToBindarr')}
          </a>
        </div>
      </div>
    );
  }

  const handleTabChange = (type) => {
    setListType(type);
    const themeParam = new URLSearchParams(window.location.search).get('theme');
    const qTheme = themeParam ? `&theme=${encodeURIComponent(themeParam)}` : '';
    const qTag = type === 'tag' && tagId ? `&tag=${encodeURIComponent(tagId)}` : '';
    const newUrl = `${window.location.protocol}//${window.location.host}${window.location.pathname}?list=${type}${qTag}${qTheme}`;
    window.history.pushState({ path: newUrl }, '', newUrl);
  };

  const header = (
    <>
      {/* Header */}
      <header className="app-header">
        <div className="logo-section">
          <div className="logo-icon"><Logo /></div>
          <h1 className="logo-text">Bindarr</h1>
        </div>
      </header>

      {/* Public Sub Navigation Tabs */}
      <div className="sub-nav-tabs" style={{ marginBottom: '1.5rem' }}>
        {['collection', 'wishlist', 'trade'].map((val) => (
          <button key={val} className={`sub-nav-tab ${listType === val ? 'active' : ''}`} onClick={() => handleTabChange(val)}>
            {t(val === 'trade' ? 'cards.trade' : `shared.${val}.tab`)}
          </button>
        ))}
        {tagId && (
          <button className={`sub-nav-tab ${listType === 'tag' ? 'active' : ''}`} onClick={() => handleTabChange('tag')}>
            {tagName || t('tags.title')}
          </button>
        )}
      </div>
    </>
  );

  if (!data) {
    return (
      <div className="app-container" style={{ paddingBottom: '3rem' }}>
        {header}
        <div style={{ display: 'flex', justifyContent: 'center', minHeight: '60vh', paddingTop: '4rem' }}>
          <div className="spinner" aria-label={t('common.loading')}></div>
        </div>
      </div>
    );
  }

  const { owner, stats } = data;
  const { summary, types, rarities, sets = [] } = stats;

  const typeChartData = types.map((entry, i) => ({ name: entry.name, value: entry.value, color: typeChartColor(entry.name, i) }));
  const rarityChartData = rarities.map((r, i) => ({ ...r, fill: CHART_PALETTE[i % CHART_PALETTE.length] }));

  const kind = ['collection', 'wishlist', 'trade'].includes(listType) ? listType : 'collection';
  const sharedTag = listType === 'tag' ? data?.tag : null;
  const listTitle = sharedTag ? sharedTag.name : t(`shared.${kind}.title`);

  const donut = (chartData, title, colorKey) => (
    <div className="glass-panel">
      <h3 className="chart-title">{title}</h3>
      <div className="chart-container" style={{ height: '220px' }}>
        {chartData.length === 0 ? (
          <div className="chart-empty">{t('shared.noData')}</div>
        ) : (
          <Suspense fallback={<ChartFallback />}>
            <SharedDonut data={chartData} colorKey={colorKey} />
          </Suspense>
        )}
      </div>
    </div>
  );

  return (
    <div className="app-container" style={{ paddingBottom: '3rem' }}>
      {header}

      {/* Title block */}
      <div className="glass-panel" style={{ marginBottom: '1.5rem' }}>
        <h2 style={{ fontSize: '1.25rem', color: 'var(--text-strong)' }}>{t('shared.ownerTitle', { owner, list: listTitle })}</h2>
      </div>

      {/* Overview stats */}
      <div className="metrics-grid" style={{ marginBottom: '1.5rem' }}>
        <div className="glass-panel metric-card">
          <div className="metric-header"><span>{t('dash.value')}</span><Trophy size={18} style={{ color: 'var(--accent-yellow)' }} /></div>
          <div className="metric-value">{summary.totalValue == null || !collection.some(card => showsWorth(card.game, card.price_trend)) ? '—' : <Price value={summary.totalValue} currency={summary.currency} />}</div>
        </div>
        <div className="glass-panel metric-card">
          <div className="metric-header"><span>{t('nav.cards')}</span><Library size={18} /></div>
          <div className="metric-value">{summary.totalCards}</div>
        </div>
        <div className="glass-panel metric-card">
          <div className="metric-header"><span>{t('shared.uniqueCards')}</span><Compass size={18} /></div>
          <div className="metric-value">{summary.uniqueCards}</div>
        </div>
      </div>

      {/* Analytics */}
      <div className="dashboard-details" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div className="glass-panel">
            <h3 className="chart-title">{t('home.bySet')}</h3>
            <div className="chart-container">
              {sets.length === 0 ? (
                <div className="chart-empty">{t('shared.noData')}</div>
              ) : (
                <Suspense fallback={<ChartFallback />}>
                  <SharedSetBars data={sets} currency={summary.currency} />
                </Suspense>
              )}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1.5rem' }}>
            {donut(typeChartData, t('deck.supertypeBreakdown'), 'color')}
            {donut(rarityChartData, t('home.byRarity'), 'fill')}
          </div>
        </div>

        {/* Top Valuable */}
        <div className="glass-panel" style={{ flex: 1 }}>
          <h3 className="chart-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Trophy size={18} style={{ color: 'var(--accent-yellow)' }} /> {t('home.dearest')}
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '1.25rem' }}>
            {topValuable.map((card) => (
              <div key={card.entry_id} role="button" tabIndex={0} onClick={() => setActiveCard(card)} onKeyDown={onActivateKey(() => setActiveCard(card))} className="dashboard-card-clickable"
                style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', background: 'var(--surface-1)', padding: '0.5rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)', cursor: 'pointer' }}>
                <CardImage card={card} style={{ width: '48px', aspectRatio: 0.718, objectFit: 'cover', borderRadius: '5px', boxShadow: '0 2px 6px rgba(0,0,0,0.4)' }} />
                <div style={{ flex: 1, overflow: 'hidden' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-strong)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{displayName(card)}</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{[card.set_name, card.rarity].filter(Boolean).join(' · ')}</div>
                </div>
                <div style={{ fontWeight: 800, color: 'var(--accent-yellow)', fontSize: '0.9rem' }}>{showsWorth(card.game, card.price_trend) && <Price value={card.price_trend} currency={card.price_currency} />}</div>
              </div>
            ))}
            {topValuable.length === 0 && <div className="chart-empty">{t('cards.empty')}</div>}
          </div>
        </div>
      </div>

      {/* Filters + Sort */}
      <div className="glass-panel" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="form-group" style={{ marginBottom: 0, flex: '1 1 220px' }}>
            <label htmlFor="shared-search">{t('common.search')}</label>
            <div style={{ position: 'relative' }}>
              <input id="shared-search" type="text" className="input-control" placeholder={t('deck.findCard')}
                value={searchFilter} onChange={(e) => setSearchFilter(e.target.value)} style={{ width: '100%', paddingLeft: '2.5rem' }} />
              <Search size={16} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            </div>
          </div>
          <div className="form-group" style={{ marginBottom: 0, flex: '1 1 160px' }}>
            <label htmlFor="shared-sort">{t('find.sort')}</label>
            <select id="shared-sort" className="select-control" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="added-newest">{t('find.order.added')}</option>
              {['name-asc', 'name-desc', 'price-desc', 'price-asc', 'qty-desc', 'set-asc', 'number-asc', 'type-asc', 'color-asc', 'rarity-desc', 'rarity-asc', 'language-asc']
                .map(key => <option key={key} value={key}>{t(`collection.sort.${key}`)}</option>)}
            </select>
          </div>
          <button className={`btn ${showFilters ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setShowFilters(s => !s)}
            style={{ padding: '0.5rem 0.9rem', height: '40px', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' }}>
            <ListFilter size={15} /> {t('find.filter')}
          </button>
        </div>

        {showFilters && (
          <div style={{ marginTop: '1rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="shared-type">{t('panel.type')}</label>
                <select id="shared-type" className="select-control" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                  <option value="">{t('sealed.allTypes')}</option>
                  {uniqueTypes.map(type => <option key={type} value={type}>{type}</option>)}
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="shared-rarity">{t('panel.rarity')}</label>
                <select id="shared-rarity" className="select-control" value={rarityFilter} onChange={(e) => setRarityFilter(e.target.value)}>
                  <option value="">{t('collection.allRarities')}</option>
                  {uniqueRarities.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="shared-finish">{t('panel.finish')}</label>
                <select id="shared-finish" className="select-control" value={printingFilter} onChange={(e) => setPrintingFilter(e.target.value)}>
                  <option value="">{t('collection.allPrintings')}</option>
                  {PRINTINGS.map(p => <option key={p} value={p}>{printingLabel(t, p)}</option>)}
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-glass)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <input type="checkbox" id="stackCardsSharedOpt" checked={stackCards} onChange={(e) => setStackCards(e.target.checked)} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                <label htmlFor="stackCardsSharedOpt" style={{ cursor: 'pointer', margin: 0, fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-strong)' }}>
                  {t('shared.stackDuplicates')}
                </label>
              </div>
              {stackCards && (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <input type="checkbox" id="stackByConditionSharedOpt" checked={stackByCondition} onChange={(e) => setStackByCondition(e.target.checked)} style={{ width: '14px', height: '14px', cursor: 'pointer' }} />
                    <label htmlFor="stackByConditionSharedOpt" style={{ cursor: 'pointer', margin: 0, fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {t('shared.separateByCondition')}
                    </label>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <input type="checkbox" id="stackByPrintingSharedOpt" checked={stackByPrinting} onChange={(e) => setStackByPrinting(e.target.checked)} style={{ width: '14px', height: '14px', cursor: 'pointer' }} />
                    <label htmlFor="stackByPrintingSharedOpt" style={{ cursor: 'pointer', margin: 0, fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {t('shared.separateByPrinting')}
                    </label>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Card grid */}
      {processedCollection.length === 0 ? (
        <div className="glass-panel" style={{ padding: '3rem 1rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
          {t(collection.length ? 'cards.noneFit' : 'cards.empty')}
        </div>
      ) : (
        <VirtualGrid items={processedCollection} renderItem={renderTile} className="card-grid" />
      )}

      {/* Read-only Card Detail Modal */}
      {activeCard && (
        <Modal onClose={() => setActiveCard(null)} label={displayName(activeCard)} className="glass-panel" style={{ maxWidth: '680px', width: '100%', maxHeight: '90vh', overflowY: 'auto', overscrollBehavior: 'contain', padding: '2rem', display: 'flex', flexWrap: 'wrap', gap: '2rem', position: 'relative' }}>
            <button className="btn btn-secondary btn-icon-only" onClick={() => setActiveCard(null)} aria-label={t('common.close')} style={{ position: 'absolute', top: '1rem', right: '1rem', borderRadius: '50%' }}>
              <X size={16} />
            </button>
            <div style={{ flex: '1 1 240px', display: 'flex', justifyContent: 'center' }}>
              <CardImage card={activeCard} style={{ width: '100%', maxWidth: '260px', aspectRatio: 0.718, objectFit: 'cover', borderRadius: 'var(--radius-md)', boxShadow: '0 8px 24px rgba(0,0,0,0.5), 0 0 15px rgba(255,255,255,0.05)' }} />
            </div>
            <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: '1rem', justifyContent: 'center' }}>
              <div>
                {activeCard.rarity && (
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', padding: '0.2rem 0.5rem', borderRadius: '4px', backgroundColor: 'rgba(234,179,8,0.1)', color: 'var(--accent-yellow)', border: '1px solid rgba(234,179,8,0.2)', display: 'inline-block', marginBottom: '0.5rem' }}>
                    {activeCard.rarity}
                  </span>
                )}
                <h3 style={{ fontSize: '1.5rem', color: 'var(--text-strong)', lineHeight: 1.2 }}>{displayName(activeCard)}</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{[activeCard.set_name, activeCard.number && `#${activeCard.number}`].filter(Boolean).join(' · ')}</p>
              </div>
              <div style={{ borderTop: '1px solid var(--border-glass)', paddingTop: '1rem', display: 'flex', gap: '2rem' }}>
                {showsWorth(activeCard.game, activeCard.price_trend) && <div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{t('dash.value')}</div>
                  <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--accent-yellow)' }}><Price value={activeCard.price_trend} currency={activeCard.price_currency} /></div>
                </div>}
                <div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{t('card.quantity')}</div>
                  <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--text-strong)' }}>×{activeCard.quantity}</div>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', background: 'var(--surface-1)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
                <dl className="card-facts">
                  {[
                    ['panel.english', translatedName(activeCard)],
                    ['panel.type', [...new Set([activeCard.supertype, ...activeCard.types, ...activeCard.subtypes])].filter(Boolean).join(', ')],
                    ['card.condition', conditionLabel(t, activeCard.condition)],
                    ['panel.finish', printingLabel(t, activeCard.printing, activeCard.game)],
                    ['card.language', langLabel(activeCard.language)],
                  ].map(([label, value]) => value && <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}
                </dl>
                {keptIn(t, activeCard, shareLocations) && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', marginTop: '0.25rem' }}>
                    <MapPin size={13} style={{ color: 'var(--accent-blue)' }} />
                    <span style={{ color: 'var(--text-muted)' }}>{t('nav.storage')}</span> <span style={{ color: 'var(--text-strong)' }}>{keptIn(t, activeCard, shareLocations)}</span>
                  </div>
                )}
              </div>
            </div>
        </Modal>
      )}
      {/* A public share with Riftbound cards carries Riot's notice too. */}
      {(data?.collection || []).some(c => c.game === 'riftbound') && <RiotNotice style={{ textAlign: 'center', padding: '0 1rem 1.5rem' }} />}
    </div>
  );
}

export default SharedCollection;
