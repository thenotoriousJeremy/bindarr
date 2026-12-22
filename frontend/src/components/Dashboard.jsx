import { memo, Suspense, useState } from 'react';
import { TrendingUp, Coins, Library, Trophy, Plus, ArrowUpRight, HandCoins } from 'lucide-react';
import { getCardDisplayName } from '../utils/langHelper';
import { priceText, currencySymbol } from '../utils/formatPrice';
import { readTimeline, changeSince, shortDay } from '../utils/valueTimeline';
import { useFx } from '../utils/useFx';
import { getPrintingBadgeLabel, getPrintingBadgeStyle } from '../utils/cardPrinting';
import { defaultGameFilter, gameOptions, showGamePicker, gameLabel } from '../utils/games';
import { useT } from '../utils/i18n';
import { onActivateKey } from '../utils/a11y';
import { lazyNamed, lazyWithReload } from '../utils/lazyWithReload';
import ChartFallback from './charts/ChartFallback';

// The plots are code-split (charts/DashboardCharts): recharts is the largest
// dependency in the app, and the numbers and lists here should not wait for it.
const charts = () => import('./charts/DashboardCharts');
const ValueTimeline = lazyNamed(charts, 'ValueTimeline');
const SetValueBars = lazyNamed(charts, 'SetValueBars');
const DistributionDonut = lazyNamed(charts, 'DistributionDonut');
import { useApi } from '../utils/useApi';
import { useShownTrigger } from '../utils/useShownTrigger';
import { CHART_PALETTE, typeChartColor } from '../utils/dashboardColors';
import CardImage from './CardImage';
import { PokemonMigrationNotice } from './PokemonMigrationBanner';
import RiotNotice from './RiotNotice';
import Price from './Price';

// The card popup is the largest thing the landing tab would otherwise load up
// front (it carries the edit form, price history and deck/list pickers), and it
// is only needed once a card is clicked.
const CardInspectorModal = lazyWithReload(() => import('./CardInspectorModal'));

function Dashboard({ active = true, statsTrigger, onNavigate, onOpenSet, setSelectedLocationId, setFocusEntryId, onUpdate, showToast, onProposeTrade, onViewTrade }) {
  const { t, locale } = useT();
  // Money and dates follow the interface language, not the browser's: a user who
  // picked German sees 1.234,56 and 3.8.2026 even on an en-US browser.
  const money = (n) => (n || 0).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // The server converts the totals into this (review item 9), so it is part of
  // every stats request and a change in Settings refetches them.
  const { currency: displayCurrency, show } = useFx();
  const [timePeriod, setTimePeriod] = useState('30d');
  // '' | 'pokemon' | 'mtg'. Collapses to the only visible game when the other is
  // hidden in Settings, so the totals never include cards the user cannot see.
  const [gameFilter, setGameFilter] = useState(() => defaultGameFilter());
  

  // Clickable Card Inspector State
  const [inspectorCard, setInspectorCard] = useState(null);

  // Both refetch whenever anything changes the collection (statsTrigger), and
  // neither blanks the page to do it: the figures already on screen stay until
  // the new ones arrive. Switching game, period or currency mid-request cannot
  // leave the older answer on screen, because only the latest request lands.
  // While another tab is shown the changes only pile up (useShownTrigger), and
  // one refetch catches up when the Dashboard is shown again.
  const shownTrigger = useShownTrigger(statsTrigger, active);
  const statsQuery = useApi(`/api/stats?currency=${displayCurrency}${gameFilter ? `&game=${gameFilter}` : ''}`, null, { deps: [shownTrigger] });
  const stats = statsQuery.data || null;
  const loading = statsQuery.loading && !stats;
  // No status: the request never reached the server (offline, or the browser's own
  // error text, such as Safari's "FetchEvent.respondWith received an error"), which
  // says nothing a person can act on.
  const error = !stats && statsQuery.error ? (statsQuery.error.status ? t('dash.errStats') : t('common.errBackend')) : null;
  const fetchStats = statsQuery.refetch;

  const historyQuery = useApi(
    `/api/stats/history?detail=1&period=${timePeriod}&currency=${displayCurrency}${gameFilter ? `&game=${gameFilter}` : ''}`,
    null,
    { enabled: !!(stats && stats.summary.totalCards > 0), deps: [shownTrigger] }
  );
  // Null until the first answer. The chart and the change under Net Worth both
  // read this one response, so they cannot disagree.
  const timeline = readTimeline(historyQuery.data);
  const loadingHistory = historyQuery.loading && !historyQuery.data;

  const renderGameTabs = () => {
    // One game shown: "All" and that game are the same list, so there is nothing
    // to switch between.
    if (!showGamePicker()) return null;
    return (
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '1rem' }}>
        <div className="sub-nav-tabs" style={{ margin: 0 }}>
          {[['', t('dash.allGames')], ...gameOptions().map(g => [g.value, g.short])].map(([val, label]) => (
            <button
              key={val || 'all'}
              type="button"
              className={`sub-nav-tab ${gameFilter === val ? 'active' : ''}`}
              style={{ padding: '0.35rem 0.85rem', fontSize: '0.75rem' }}
              onClick={() => setGameFilter(val)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    );
  };

  if (loading) {
    return <div className="spinner"></div>;
  }

  if (error) {
    return (
      <div className="glass-panel" style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
        <p>{t('dash.errLoad', { error })}</p>
        <button className="btn btn-primary" onClick={fetchStats} style={{ marginTop: '1rem' }}>{t('dash.retry')}</button>
      </div>
    );
  }

  if (!stats || stats.summary.totalCards === 0) {
    const isFiltered = Boolean(gameFilter);
    const gameName = isFiltered ? gameLabel(gameFilter, true) : '';
    return (
      <div>
        {renderGameTabs()}
        <div className="glass-panel" style={{ textAlign: 'center', padding: '3rem 1.5rem', color: 'var(--text-secondary)' }}>
          <TrendingUp size={48} style={{ color: 'var(--accent-red)', marginBottom: '1.5rem', opacity: 0.8 }} />
          <h2 style={{ color: 'var(--text-strong)', marginBottom: '0.5rem' }}>
            {isFiltered ? t('dash.emptyFilteredTitle', { game: gameName }) : t('dash.emptyTitle')}
          </h2>
          <p style={{ maxWidth: '400px', margin: '0 auto 1.5rem auto' }}>
            {isFiltered ? t('dash.emptyFilteredBody', { game: gameName }) : t('dash.emptyBody')}
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem' }}>
            <div style={{ display: 'inline-block' }}>
              <button className="btn btn-primary" onClick={() => onNavigate && onNavigate('add-cards')}>{t('dash.goToAddCards')}</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const { summary, types, rarities, sets, topValuable, recentAdditions = [], setProgress } = stats;

  // Each type in its card-category colour (utils/dashboardColors), or a distinct
  // palette colour by index so slices are never all the same gray.
  const typeChartData = types.map((t, i) => {
    const fill = typeChartColor(t.name, i);
    return { name: t.name, value: t.value, color: fill, fill };
  });
  const rarityChartData = rarities.map((r, i) => ({ ...r, fill: CHART_PALETTE[i % CHART_PALETTE.length] }));

  // What the money on this page is in. `valueCurrency` is the display currency
  // when the server could convert everything, the collection's one currency when
  // it could not but did not need to, and null for a mix with no rates — then
  // only the per-currency subtotals are shown, never their sum.
  const unit = summary.valueCurrency;
  const unitSymbol = unit ? currencySymbol(unit) : '';
  const subtotals = Object.entries(summary.valueByCurrency || {});
  const subtotalText = subtotals.map(([c, v]) => priceText(v, c)).join(' + ');
  // Points have no value when the collection cannot be given one total.
  const chartHistory = (timeline?.points || [])
    .filter(p => p.value != null)
    .map(p => ({ ...p, date: p.label ?? shortDay(p.at, locale) }));
  const chartSets = sets.filter(s => s.value != null);
  // What copies sold fetched, less what they cost (sales recorded in Trades &
  // Gifts): a card of its own beside the unrealized gain, once anything is sold.
  const realized = summary.realized;
  const showRealized = !!realized && realized.sold > 0;

  return (
    <div>
      {renderGameTabs()}
      <PokemonMigrationNotice onNavigate={onNavigate} />

      {/* Metrics Summary Grid */}
      <div className={showRealized ? 'metrics-grid metrics-grid--five' : 'metrics-grid'}>
        {/* Net Worth Card with historical switcher */}
        <div className="glass-panel metric-card accent-networth">
          <div className="metric-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
              <span className="metric-icon" style={{ width: '28px', height: '28px' }}><TrendingUp size={16} /></span>
              {t('dash.netWorth')}
            </span>
            <div style={{ display: 'flex', gap: '4px', background: 'var(--surface-2)', padding: '2px', borderRadius: '4px' }}>
              {['7d', '30d', '1y', '5y'].map(p => (
                <button 
                  key={p} 
                  type="button" 
                  onClick={() => setTimePeriod(p)}
                  style={{
                    padding: '2px 6px',
                    fontSize: '0.65rem',
                    border: 'none',
                    borderRadius: '3px',
                    background: timePeriod === p ? 'var(--type-grass)' : 'transparent',
                    color: 'var(--text-strong)',
                    cursor: 'pointer',
                    fontWeight: 700,
                    transition: 'all 0.15s ease'
                  }}
                >
                  {p.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <div className="metric-value">
            {summary.totalValue != null ? `${unitSymbol}${money(summary.totalValue)}` : (subtotalText || priceText(0))}
          </div>
          {/* Converted totals say so, with the rate date and the amounts as quoted;
              a mix with no rates says why there is no single total. */}
          {summary.converted && (
            <div className="metric-footer" style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
              <span>{t('fx.convertedTotal', { currency: unit, date: summary.fxDate })}</span>
              <span>{t('fx.subtotals', { list: subtotals.map(([c, v]) => priceText(v, c)).join(' · ') })}</span>
            </div>
          )}
          {summary.totalValue == null && subtotals.length > 1 && (
            <div className="metric-footer" style={{ color: 'var(--text-muted)' }}>
              <span>{t('fx.noRatesTotal')}</span>
            </div>
          )}
          <NetWorthChange timeline={timeline} currency={unit} />
        </div>

        {/* Total Invested (cost basis) */}
        <div className="glass-panel metric-card accent-invested">
          <div className="metric-header">
            <span>{t('dash.totalInvested')}</span>
            <span className="metric-icon"><Coins size={18} /></span>
          </div>
          <div className="metric-value">{currencySymbol()}{money(summary.totalSpent)}</div>
          <div className="metric-footer">
            <span>{t('dash.avgPerCard', { price: summary.avgCardValue != null ? priceText(summary.avgCardValue, unit) : '—' })}</span>
          </div>
        </div>

        {/* Unrealized Gain / ROI */}
        {(() => {
          const roi = summary.roi || { abs: 0, pct: null };
          // abs is null when the value could not be put in the display currency,
          // which is the currency purchase prices were typed in.
          const noRate = roi.abs == null;
          const isPositive = (roi.abs || 0) >= 0;
          return (
            <div className={`glass-panel metric-card ${isPositive ? 'accent-gain-up' : 'accent-gain-down'}`}>
              <div className="metric-header">
                <span>{t('dash.unrealizedGain')}</span>
                <span className="metric-icon"><ArrowUpRight size={18} style={{ transform: isPositive ? 'none' : 'rotate(90deg)' }} /></span>
              </div>
              <div className="metric-value" style={{ color: isPositive ? 'var(--accent-green)' : 'var(--accent-red)' }}>
                {noRate ? '—' : `${isPositive ? '+' : '−'}${currencySymbol()}${money(Math.abs(roi.abs))}`}
              </div>
              <div className="metric-footer">
                <span>{noRate ? t('fx.gainNeedsRate') : roi.pct === null ? t('dash.roiUnset') : t('dash.roiVsCost', { pct: `${isPositive ? '+' : ''}${roi.pct}` })}</span>
              </div>
            </div>
          );
        })()}

        {showRealized && <RealizedGainCard realized={realized} />}

        {/* Total Cards count */}
        <div className="glass-panel metric-card accent-cards">
          <div className="metric-header">
            <span>{t('dash.totalCards')}</span>
            <span className="metric-icon"><Library size={18} /></span>
          </div>
          <div className="metric-value">{summary.totalCards}</div>
          <div className="metric-footer">
            <span>{t('dash.uniqueCount', { count: summary.uniqueCards })}{summary.unsortedCount > 0 ? ` • ${t('dash.unsortedCount', { count: summary.unsortedCount })}` : ''}</span>
          </div>
        </div>
      </div>

      {/* Net Worth History Timeline Chart */}
      <div className="glass-panel" style={{ marginBottom: '1.5rem', padding: '1.5rem 1.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h3 className="chart-title" style={{ margin: 0 }}>{t('dash.timelineTitle')}</h3>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            {t('dash.timelineRange', { range: timePeriod.toUpperCase() })}
          </span>
        </div>
        <div className="chart-container" style={{ height: '240px', position: 'relative' }}>
          {loadingHistory ? (
            <div className="spinner" style={{ position: 'absolute', top: '45%', left: '45%' }}></div>
          ) : chartHistory.length < 2 ? (
            <div className="chart-empty">{historyQuery.error ? t('dash.errStats') : t('fx.noRatesTotal')}</div>
          ) : (
            <Suspense fallback={<ChartFallback />}>
              <ValueTimeline data={chartHistory} symbol={unitSymbol} />
            </Suspense>
          )}
        </div>
      </div>

      {/* Main Charts & Analytics Details */}
      <div className="dashboard-details">
        {/* Left Column: Charts */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          
          {/* Card Value by Set Chart */}
          <div className="glass-panel">
            <h3 className="chart-title">{t('dash.valueBySet')}</h3>
            <div className="chart-container">
              {chartSets.length === 0 ? (
                <div className="chart-empty">{t('dash.noSetData')}</div>
              ) : (
              <Suspense fallback={<ChartFallback />}>
                <SetValueBars data={chartSets} symbol={unitSymbol} />
              </Suspense>
              )}
            </div>
          </div>

          {/* minmax(0, …) for the same reason as .dashboard-details. */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '1.5rem' }}>
            {/* Type Distribution Donut Chart */}
            <div className="glass-panel">
              <h3 className="chart-title">{t(gameFilter === 'mtg' ? 'dash.colorDistribution' : gameFilter === 'riftbound' ? 'dash.domainDistribution' : 'dash.typeDistribution')}</h3>
              {gameFilter === 'riftbound' && <RiotNotice style={{ margin: '0 0 0.5rem' }} />}
              <div className="chart-container" style={{ height: '220px' }}>
                {typeChartData.length === 0 ? (
                  <div className="chart-empty">{t('dash.noTypeData')}</div>
                ) : (
                <Suspense fallback={<ChartFallback />}>
                  <DistributionDonut data={typeChartData} colorKey="color" innerRadius={50} outerRadius={80} />
                </Suspense>
                )}
              </div>
            </div>

            {/* Rarity Distribution Chart */}
            <div className="glass-panel">
              <h3 className="chart-title">{t('dash.rarityDistribution')}</h3>
              <div className="chart-container" style={{ height: '220px' }}>
                {rarityChartData.length === 0 ? (
                  <div className="chart-empty">{t('dash.noRarityData')}</div>
                ) : (
                <Suspense fallback={<ChartFallback />}>
                  <DistributionDonut data={rarityChartData} colorKey="fill" innerRadius={45} outerRadius={78} legendEllipsis />
                </Suspense>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Mini Tables & Lists */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          
          {/* Top Valuable Cards */}
          <div className="glass-panel" style={{ flex: 1 }}>
            <h3 className="chart-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Trophy size={18} style={{ color: 'var(--accent-yellow)' }} />
              {t('dash.topValuable')}
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1.25rem' }}>
              {topValuable.map((card, idx) => (
                <div 
                  key={idx} 
                  role="button" tabIndex={0} onClick={() => setInspectorCard(card)} onKeyDown={onActivateKey(() => setInspectorCard(card))}
                  style={{ 
                    display: 'flex', 
                    gap: '0.75rem', 
                    alignItems: 'center',
                    background: 'var(--surface-1)',
                    padding: '0.5rem', 
                    borderRadius: 'var(--radius-sm)', 
                    border: '1px solid var(--border-glass)',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease'
                  }}
                  className="dashboard-card-clickable"
                >
                  <CardImage card={card} style={{ width: '56px', aspectRatio: 0.718, objectFit: 'cover', borderRadius: '5px', boxShadow: '0 2px 6px rgba(0,0,0,0.4)' }} />
                  <div style={{ flex: 1, overflow: 'hidden' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-strong)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {getCardDisplayName(card.name, card.language, card.printed_name)}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                      <span>{card.set_name} • {card.rarity}</span>
                      {card.printing && card.printing !== 'Normal' && (
                        <span style={{ fontSize: '0.55rem', fontWeight: 800, padding: '1px 4px', borderRadius: '3px', flexShrink: 0, ...getPrintingBadgeStyle(card.printing) }}>
                          {getPrintingBadgeLabel(card.printing, t)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 800, color: 'var(--accent-yellow)', fontSize: '0.95rem' }}><Price value={card.price_trend} currency={card.price_currency} /><span style={{ fontSize: '0.6rem', fontWeight: 500, color: 'var(--text-muted)' }}> {t('dash.each')}</span></div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                      {card.quantity > 1 ? t('dash.qtyTotal', { qty: card.quantity, price: show(card.price_trend * card.quantity, card.price_currency).text }) : t('dash.qty', { qty: 1 })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Recent Additions */}
          {recentAdditions.length > 0 && (
            <div className="glass-panel" style={{ flex: 1 }}>
              <h3 className="chart-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Plus size={18} style={{ color: 'var(--accent-blue)' }} />
                {t('dash.recentAdditions')}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginTop: '1.25rem' }}>
                {recentAdditions.map((card, idx) => (
                  <div
                    key={idx}
                    role="button" tabIndex={0} onClick={() => setInspectorCard(card)} onKeyDown={onActivateKey(() => setInspectorCard(card))}
                    style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', background: 'var(--surface-1)', padding: '0.5rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)', cursor: 'pointer', transition: 'all 0.2s ease' }}
                    className="dashboard-card-clickable"
                  >
                    <CardImage card={card} style={{ width: '48px', aspectRatio: 0.718, objectFit: 'cover', borderRadius: '5px', boxShadow: '0 2px 6px rgba(0,0,0,0.4)' }} />
                    <div style={{ flex: 1, overflow: 'hidden' }}>
                      <div style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-strong)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {getCardDisplayName(card.name, card.language, card.printed_name)}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <span>{card.set_name} • #{card.number}</span>
                        {card.printing && card.printing !== 'Normal' && (
                          <span style={{ fontSize: '0.55rem', fontWeight: 800, padding: '1px 4px', borderRadius: '3px', flexShrink: 0, ...getPrintingBadgeStyle(card.printing) }}>
                            {getPrintingBadgeLabel(card.printing, t)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, color: 'var(--accent-yellow)', fontSize: '0.8rem' }}><Price value={card.price_trend} currency={card.price_currency} /><span style={{ fontSize: '0.55rem', fontWeight: 500, color: 'var(--text-muted)' }}> {t('dash.each')}</span></div>
                      <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>{card.quantity > 1 ? t('dash.qty', { qty: card.quantity }) : (card.added_at ? new Date(card.added_at).toLocaleDateString(locale) : '')}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Set Completion progress tracker */}
          {setProgress.length > 0 && (
            <div className="glass-panel">
              <h3 className="chart-title">{t('dash.setProgress')}</h3>
              <div className="set-progress-grid" style={{ marginTop: '1rem' }}>
                {setProgress.map((set, idx) => (
                  // Opens the set's full card list, missing cards included. The game
                  // goes along when one is picked; the Sets tab works it out otherwise.
                  <div
                    key={idx}
                    className="set-progress-item dashboard-card-clickable"
                    role="button"
                    tabIndex={0}
                    title={t('dash.openSet')}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onOpenSet && onOpenSet({ setId: set.setId, game: gameFilter || null })}
                    onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && onOpenSet) { e.preventDefault(); onOpenSet({ setId: set.setId, game: gameFilter || null }); } }}
                  >
                    <div className="set-progress-header">
                      <span style={{ color: 'var(--text-strong)' }}>{set.setName}</span>
                      <span style={{ color: 'var(--text-secondary)' }}>{set.ownedUnique} / {set.totalCards} ({set.percent}%)</span>
                    </div>
                    <div className="set-progress-bar-bg">
                      <div className="set-progress-bar-fill" style={{ width: `${set.percent}%` }}></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Card Inspector Modal Overlay. Mounted only while a card is open, so its
          chunk is fetched on the first click rather than with the Dashboard. */}
      {inspectorCard && (
        <Suspense fallback={<div className="modal-overlay" aria-busy="true"><div className="spinner" aria-label={t('common.loading')} /></div>}>
          <CardInspectorModal
            card={inspectorCard}
            onClose={() => setInspectorCard(null)}
            onUpdate={onUpdate}
            showToast={showToast}
            onProposeTrade={onProposeTrade}
            onViewTrade={onViewTrade}
            onViewStorage={(card) => {
              if (setSelectedLocationId) setSelectedLocationId(card.location_id || 'unsorted');
              if (setFocusEntryId) setFocusEntryId(card.entry_id || card.id);
              onNavigate('storage');
              setInspectorCard(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

// Under Net Worth: how far prices moved the line on the chart below, and, when
// cards joined the collection in that range, what they added to it. The two add
// up to what the line rose.
export function NetWorthChange({ timeline, currency }) {
  const { t, locale } = useT();
  const change = timeline?.change;
  if (!change) return null;
  const signed = (n) => `${n < 0 ? '−' : '+'}${priceText(Math.abs(n), currency)}`;
  const since = changeSince(timeline);
  const falling = change.price < 0;
  return (
    <div className="networth-change">
      {timeline.recordedSince === null ? (
        <div className="metric-footer"><span>{t('dash.pricesFromNow')}</span></div>
      ) : (
        <div className={`metric-footer ${change.price > 0 ? 'positive' : falling ? 'negative' : ''}`}>
          <TrendingUp size={12} aria-hidden="true" style={{ transform: falling ? 'rotate(180deg)' : 'none' }} />
          <span>
            {signed(change.price)}{change.percent != null && ` (${change.percent > 0 ? '+' : ''}${change.percent.toLocaleString(locale)}%)`}
            {since && ` ${t('dash.changeSince', { date: shortDay(since, locale) })}`}
          </span>
        </div>
      )}
      {change.addedCopies > 0 && (
        <div className="metric-footer"><span>{t('dash.cardsAdded', { amount: signed(change.added) })}</span></div>
      )}
    </div>
  );
}

// Realized Gain: what the copies sold fetched, less what they cost (/api/stats
// summary.realized). Like the unrealized gain, its amounts come only when the
// collection's value is in the currency prices were typed in; null means not.
export function RealizedGainCard({ realized }) {
  const { t, locale } = useT();
  const money = (n) => (n || 0).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const noRate = realized.gain == null;
  const isPositive = (realized.gain || 0) >= 0;
  return (
    <div className={`glass-panel metric-card ${isPositive ? 'accent-gain-up' : 'accent-gain-down'}`}>
      <div className="metric-header">
        <span>{t('sale.realizedGain')}</span>
        <span className="metric-icon"><HandCoins size={18} /></span>
      </div>
      <div className="metric-value" style={noRate ? undefined : { color: isPositive ? 'var(--accent-green)' : 'var(--accent-red)' }}>
        {noRate ? '—' : `${isPositive ? '+' : '−'}${currencySymbol()}${money(Math.abs(realized.gain))}`}
      </div>
      <div className="metric-footer" style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
        <span>
          {noRate
            ? t('fx.gainNeedsRate')
            : t('sale.realizedSold', { count: realized.sold, proceeds: `${currencySymbol()}${money(realized.proceeds)}` })}
        </span>
        {!noRate && realized.unknownCost > 0 && <span>{t('sale.realizedNoCost', { count: realized.unknownCost })}</span>}
      </div>
    </div>
  );
}

export default memo(Dashboard);
