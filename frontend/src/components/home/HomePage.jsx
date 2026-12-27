import { memo, Suspense, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import CardImage from '../CardImage';
import EmptyCards from '../cards/EmptyCards';
import GamesTable from '../GamesTable';
import { PokemonMigrationNotice } from '../PokemonMigrationBanner';
import HomeNumbers from './HomeNumbers';
import Moved from './Moved';
import Todo from './Todo';
import ValueChart from './ValueChart';
import { gameLabel, showsWorth } from '../../utils/games';
import { useCurrentGame, useShownGames } from '../../utils/currentGame';
import { displayName } from '../../utils/languages';
import { priceText } from '../../utils/formatPrice';
import { navigate, useTabParam } from '../../utils/router';
import { routePath } from '../../utils/routes';
import { lazyWithReload } from '../../utils/lazyWithReload';
import { readTimeline } from '../../utils/valueTimeline';
import { useApi } from '../../utils/useApi';
import { useFx } from '../../utils/useFx';
import { useShownTrigger } from '../../utils/useShownTrigger';
import { useT } from '../../utils/i18n';

// The card's pop-up is large, and only needed once a card is pressed.
const OpenedCard = lazyWithReload(() => import('../finder/OpenedCard'));

const PERIODS = ['30d', '1y', 'all'];

// Home, and its other page "In numbers" (/stats): both read the same answers, so the
// amounts on them are the same. Home says what the cards are worth, what there is to do
// with them, and shows a few: the newest, the dearest, the sets that are filling up.
// `nav` is App's cardNav.
function HomePage({ active = true, statsTrigger, nav, onUpdate, showToast, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const numbers = useTabParam('dashboard') === 'stats';
  // The server converts the totals into this, so a change in Settings reads them again.
  const { currency, show } = useFx();
  const [period, setPeriod] = useState('30d');
  const [opened, setOpened] = useState(null); // what OpenedCard shows
  // '' is All games: every game that is switched on, so the totals never include cards
  // the user cannot see.
  const game = useCurrentGame();
  const shownGames = useShownGames();
  const ofGame = game ? `game=${game}` : `games=${shownGames.join()}`;

  // Read again after every change to the cards (while another tab is shown, once when
  // Home is shown again). What is on screen stays until the new numbers arrive.
  const stamp = useShownTrigger(statsTrigger, active);
  const statsQuery = useApi(`/api/stats?currency=${currency}&${ofGame}`, null, { deps: [stamp] });
  const stats = statsQuery.data || null;
  const some = !!stats && stats.summary.totalCards > 0;
  // With no value to speak of, Home counts the cards instead.
  const priced = some && showsWorth(game, stats.summary.totalValue ?? 1);
  const historyQuery = useApi(`/api/stats/history?detail=1&period=${period}&currency=${currency}&${ofGame}`, null, { enabled: priced, deps: [stamp] });
  // The chart and the change above it read this one answer, so they cannot disagree.
  const timeline = readTimeline(historyQuery.data);
  const todoQuery = useApi(`/api/stats/todo?currency=${currency}&${ofGame}`, null, { enabled: some && !numbers, deps: [stamp] });

  // The games beside each other: in All games, and where the app's game has no cards.
  const nothing = !!stats && !some;
  const gamesQuery = useApi(`/api/stats/games?currency=${currency}&games=${shownGames.join()}`, null, { enabled: !!stats && (!game || nothing), deps: [stamp] });
  const byGame = gamesQuery.data?.games || [];
  const gamesTable = byGame.length > 0 && <GamesTable games={byGame} currency={gamesQuery.data.currency} />;

  if (!stats && statsQuery.error) {
    // No status: the request never reached the server, and what the browser says of that
    // (Safari: "FetchEvent.respondWith received an error") is nothing to act on.
    return (
      <div className="cards-none">
        <p>{statsQuery.error.status ? t('dash.errStats') : t('common.errBackend')}</p>
        <button type="button" className="btn btn-primary" onClick={statsQuery.refetch}>{t('common.retry')}</button>
      </div>
    );
  }
  if (!stats || (nothing && gamesQuery.loading && !gamesQuery.data)) return <div key="wait" className="spinner" />;
  if (nothing) {
    const most = byGame.reduce((a, b) => (b.cards > (a?.cards || 0) ? b : a), null);
    return (
      <div className="home">
        <EmptyCards game={game} other={most && { game: most.game, n: most.cards }} nav={nav} />
        {gamesTable}
      </div>
    );
  }

  const periods = (
    <div className="home-periods" role="group" aria-label={t('dash.range')}>
      {PERIODS.map(p => <button key={p} type="button" className="finder-chip" aria-pressed={period === p} onClick={() => setPeriod(p)}>{t(`home.period.${p}`)}</button>)}
    </div>
  );
  const chart = <ValueChart timeline={timeline} query={historyQuery} currency={stats.summary.valueCurrency} />;

  if (numbers) {
    return <HomeNumbers stats={stats} game={game} timeline={timeline} periods={priced && periods} chart={priced && chart} nav={nav} />;
  }

  const { summary, topValuable, recentAdditions = [] } = stats;
  const collecting = stats.setProgress.filter(set => set.ownedUnique < set.totalCards).slice(0, 3);
  // In All games a card says which one it is of.
  const about = (card) => [!game && gameLabel(card.game, true), card.set_name, card.number && `#${card.number}`].filter(Boolean).join(' · ');
  const open = (card) => setOpened({ entries: [card.entry_id] });
  const todo = <Todo data={todoQuery.data} nav={nav} onOpen={setOpened} />;

  return (
    <div className="home">
      <PokemonMigrationNotice onNavigate={nav.goTab} />
      <div className="home-head">
        <div>
          <h1 title={summary.converted ? t('fx.convertedTotal', { currency: summary.valueCurrency, date: summary.fxDate }) : undefined}>{priced ? worthText(summary) : t('cards.nCards', { count: summary.totalCards })}</h1>
          {priced && <p>{t('cards.nCards', { count: summary.totalCards })} <Moved timeline={timeline} period={period} currency={summary.valueCurrency} /></p>}
        </div>
        <button type="button" className="finder-link" onClick={() => navigate(routePath('dashboard', 'stats'))}>{t('home.numbers')} <ArrowRight size={16} aria-hidden="true" /></button>
        {priced && periods}
      </div>
      {priced && chart}
      {!game && gamesTable}

      <div className="home-columns">
        <div>
          {priced && todo}
          {recentAdditions.length > 0 && (
            <section className="glass-panel home-panel">
              <header>
                <h2>{t('home.lately')}</h2>
                <button type="button" className="finder-link" onClick={() => nav.showCards()}>{t('cards.all')} <ArrowRight size={16} aria-hidden="true" /></button>
              </header>
              <div className="home-lately">
                {recentAdditions.map(card => (
                  <button key={card.entry_id} type="button" onClick={() => open(card)} title={about(card)}>
                    <CardImage card={card} alt="" loading="lazy" />
                    <b>{displayName(card)}</b>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
        <div>
          {!priced && todo}
          {collecting.length > 0 && (
            <section className="glass-panel home-panel">
              <header>
                <h2>{t('home.collecting')}</h2>
                <button type="button" className="finder-link" onClick={() => nav.goTab('sets')}>{t('sets.allSets')} <ArrowRight size={16} aria-hidden="true" /></button>
              </header>
              {collecting.map(set => (
                <button key={`${set.game}|${set.setId}`} type="button" className="home-row home-set" onClick={() => nav.openSet(set)}>
                  <span><b>{set.setName}</b><b>{t('home.ofSet', { owned: set.ownedUnique, total: set.totalCards })}</b></span>
                  <span className="home-bar" aria-hidden="true"><i style={{ width: `${set.percent}%` }} /></span>
                  <small>{t('deck.status.short', { count: set.totalCards - set.ownedUnique })}</small>
                </button>
              ))}
            </section>
          )}
          {priced && <section className="glass-panel home-panel">
            <header><h2>{t('home.dearest')}</h2></header>
            {topValuable.slice(0, 4).map((card) => {
              const moved = card.moved == null ? null : show(Math.abs(card.moved), card.price_currency);
              return (
                <button key={card.entry_id} type="button" className="home-row home-card" onClick={() => open(card)}>
                  <CardImage card={card} alt="" loading="lazy" />
                  <span><b>{displayName(card)}</b><small>{about(card)}</small></span>
                  <span className="home-money">
                    <b>{show(card.price_trend, card.price_currency).text}</b>
                    {moved?.amount >= 0.01 && <small className={card.moved > 0 ? 'home-up' : 'home-down'} title={t('dash.last30')}>{card.moved > 0 ? '+' : '−'}{moved.text}</small>}
                  </span>
                </button>
              );
            })}
          </section>}
        </div>
      </div>

      {opened && <Suspense fallback={<div className="modal-overlay" aria-busy="true"><div className="spinner" aria-label={t('common.loading')} /></div>}><OpenedCard what={opened} onClose={() => setOpened(null)} onChanged={onUpdate} showToast={showToast} onShowCopy={nav.showCopy} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade} /></Suspense>}
    </div>
  );
}

// What the cards are worth: one amount where they could be brought into one currency, else
// one for each. Never their sum.
function worthText({ totalValue, valueCurrency, valueByCurrency }) {
  if (totalValue != null) return priceText(totalValue, valueCurrency);
  return Object.entries(valueByCurrency || {}).map(([c, v]) => priceText(v, c)).join(' + ') || priceText(0);
}

export default memo(HomePage);
