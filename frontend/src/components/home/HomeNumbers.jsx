import { ArrowLeft, ArrowRight, CircleHelp } from 'lucide-react';
import RiotNotice from '../RiotNotice';
import { navigateUp } from '../../utils/router';
import { getCurrency, priceText } from '../../utils/formatPrice';
import { showsWorth } from '../../utils/games';
import { formatCount } from '../../utils/translate';
import { useT } from '../../utils/i18n';

const SETS = 6;
const RARITIES = 7;

// How the bars of a kind of card are found again on the Cards page (utils/cardsView.js),
// where that is not by the type itself. Null: there is no telling them apart there.
const TYPES = {
  Trainer: () => ({ supertypeFilter: ['Trainer', 'Energy'] }),
  Land: () => ({ searchFilter: 't:land' }),
  Colorless: (game) => (game === 'pokemon' ? { typeFilter: ['Colorless'] } : null),
};

// The largest `most` of them, and the rest as one bar. `items` are { name, value, filters },
// largest first; `rest` names that bar.
function shorten(items, most, rest) {
  if (items.length <= most + 1) return items;
  const others = items.slice(most);
  return [...items.slice(0, most), { name: rest, value: others.reduce((n, x) => n + x.value, 0), other: true }];
}

// Values side by side as bars, each with its number. One that `filters` can find opens
// the cards behind it.
function Bars({ title, items, format, nav, children }) {
  const { t } = useT();
  const most = Math.max(...items.map(item => item.value), 0);
  return (
    <section className="glass-panel home-panel">
      <header><h2>{title}</h2></header>
      {children}
      {!items.length && <p className="home-note">{t('home.noBars')}</p>}
      <ul className="home-bars">
        {items.map((item) => {
          const row = (
            <>
              <span>{item.name}</span>
              <span className="home-stretch" aria-hidden="true"><i className={item.other ? 'other' : undefined} style={{ width: `${most ? Math.max(1, (item.value / most) * 100) : 0}%` }} /></span>
              <b>{format(item.value)}</b>
            </>
          );
          return <li key={`${item.name}${item.other ? '…' : ''}`}>{item.filters ? <button type="button" onClick={() => nav.showCards(item.filters)}>{row}</button> : <div>{row}</div>}</li>;
        })}
      </ul>
    </section>
  );
}

// Home "In numbers" (/stats): what the cards are worth, what was paid, what that gained,
// and what they are made of. In a game nobody prices it is about what was paid, and how
// many cards there are of each kind.
export default function HomeNumbers({ stats, game, timeline, periods, chart, nav }) {
  const { t } = useT();
  const { summary } = stats;
  const unit = summary.valueCurrency;
  const { paid, realized } = summary;
  const typed = (n) => priceText(n, getCurrency());
  const gain = (n) => (n == null ? { value: '—' } : { value: `${n < 0 ? '−' : '+'}${typed(Math.abs(n))}`, tone: n < 0 ? 'home-down' : 'home-up' });
  const unpaid = summary.totalCards - (paid?.cards ?? summary.totalCards);
  const each = Object.entries(summary.valueByCurrency || {}).map(([c, v]) => priceText(v, c));

  const priced = showsWorth(game, summary.totalValue ?? 1);
  const spent = priced ? paid : paid?.cards > 0 && paid;

  const tiles = [
    priced && { key: 'worth', value: summary.totalValue != null ? priceText(summary.totalValue, unit) : each.join(' + ') || priceText(0), about: t('cards.nCards', { count: summary.totalCards }) },
    spent && { key: 'paid', value: typed(summary.totalSpent), about: t('home.forSome', { count: paid.cards }) },
    priced && paid && { key: paid.gain < 0 ? 'loss' : 'gain', ...gain(paid.cards ? paid.gain : null), about: paid.cards && paid.worth == null ? t('fx.gainNeedsRate') : paid.cards ? t('home.worthNow', { price: priceText(paid.worth, unit) }) : t('home.nonePaid') },
    realized?.sold > 0 && {
      key: 'sold', ...gain(realized.gain),
      about: realized.gain == null ? t('fx.gainNeedsRate') : [t('home.sold', { count: realized.sold, price: typed(realized.proceeds) }), realized.unknownCost > 0 && t('sale.realizedNoCost', { count: realized.unknownCost })].filter(Boolean).join(' · '),
    },
  ].filter(Boolean);

  const byCount = (list) => [...list].sort((a, b) => b.value - a.value);
  const sets = stats.sets.filter(set => !priced || set.value != null).map(set => ({ name: set.name, value: priced ? set.value : set.count, filters: { setFilter: [set.name] } }));
  const otherSets = (summary.setCount ?? sets.length) - SETS;
  const all = priced ? summary.totalValue : summary.totalCards;
  const bySet = otherSets > 0 && sets.length > SETS
    ? [...sets.slice(0, SETS), { name: t('home.otherSets', { count: otherSets }), value: Math.max(0, all - sets.slice(0, SETS).reduce((n, s) => n + s.value, 0)), other: true }]
    : sets;
  const byType = byCount(stats.types).map(({ name, value }) => ({
    name: name === 'Trainer' ? t('home.trainers') : name, value, filters: TYPES[name] ? TYPES[name](game) : { typeFilter: [name] },
  }));
  const byRarity = shorten(byCount(stats.rarities).map(({ name, value }) => ({ name, value, filters: name === 'Unknown' ? null : { rarityFilter: [name] } })), RARITIES, t('home.other'));
  const rated = stats.rarities.some(({ name }) => name !== 'Unknown');
  const added = priced && timeline?.change?.addedCopies > 0 ? timeline.change.added : 0;

  return (
    <div className="home">
      <div className="home-head">
        <div><h1>{t('home.numbers')}</h1></div>
        <button type="button" className="finder-link" onClick={() => navigateUp('/')}><ArrowLeft size={16} aria-hidden="true" /> {t('nav.home')}</button>
        {periods}
      </div>
      {tiles.length > 0 && <dl className="home-tiles">
        {tiles.map(({ key, value, about, tone }) => (
          <div key={key} className="glass-panel">
            <dt>{t(`home.tile.${key}`)}</dt>
            <dd className={tone} style={{ '--chars': value.length }}>{value}</dd>
            <dd>{about}</dd>
          </div>
        ))}
      </dl>}
      {summary.converted && <p className="home-note">{t('fx.convertedTotal', { currency: unit, date: summary.fxDate })}<br />{t('fx.subtotals', { list: each.join(' · ') })}</p>}
      {summary.totalValue == null && each.length > 1 && <p className="home-note">{t('fx.noRatesTotal')}</p>}
      {spent && unpaid > 0 && (
        <div className="glass-panel home-ask">
          <CircleHelp size={20} aria-hidden="true" />
          <span>{t('home.unpaid', { count: unpaid })}</span>
          <button type="button" className="finder-link" onClick={() => nav.showCards({ paidMax: '0', viewMode: 'table' })}>{t('home.fillIn')} <ArrowRight size={16} aria-hidden="true" /></button>
        </div>
      )}
      {chart}
      {added > 0 && <p className="home-note">{t('home.added', { price: priceText(added, unit) })}</p>}
      <div className="home-kinds">
        <Bars title={t(priced ? 'home.bySet' : 'home.nBySet')} items={bySet} format={(n) => (priced ? priceText(n, unit) : formatCount(n))} nav={nav} />
        <Bars title={t(game === 'mtg' ? 'home.byColor' : game === 'riftbound' ? 'home.byDomain' : 'home.byType')} items={byType} format={formatCount} nav={nav}>
          {game === 'riftbound' && <RiotNotice style={{ margin: '0 0 0.5rem' }} />}
        </Bars>
        {rated && <Bars title={t('home.byRarity')} items={byRarity} format={formatCount} nav={nav} />}
      </div>
    </div>
  );
}
