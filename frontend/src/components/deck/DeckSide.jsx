import { useState } from 'react';
import { CircleAlert, CircleCheck, Heart } from 'lucide-react';
import RiotNotice from '../RiotNotice';
import { useT } from '../../utils/i18n';
import { displayName } from '../../utils/languages';
import { deckWarnings, isBasicEnergyOrLand, isOutsideDeck, isSideboard, offersSideboard, ruleWarningText } from '../../utils/deckRules';
import { copiesIn, costBuckets } from '../../utils/deckView';
import { missingCopies } from './deckHelpers';
import { useMoney } from './deckActions';
import DeckStats from './DeckStats';

const SHORT_NAMED = 4;

// What the open deck costs to play, whether it is ready, and the rest of what is
// known about it.
export default function DeckSide({ deck, game, rules, onWant }) {
  const { t } = useT();
  const money = useMoney();
  const [more, setMore] = useState(false);
  const main = deck.cards.filter(c => !isSideboard(c));
  const side = deck.cards.filter(isSideboard);
  const total = copiesIn(main, game);
  const target = deck.target_size || rules.size.exact || rules.size.min || 60;
  const sideCount = copiesIn(side, game);
  const sideMax = rules.sideboard?.max ?? null;
  // The size has a line of its own.
  const warnings = deckWarnings({ game, format: deck.format, cards: deck.cards }).filter(w => !/^size_/.test(w.code));
  const sizeBroken = total < target || (rules.size.exact && total > rules.size.exact);
  const short = deck.cards.filter(c => missingCopies(c) > 0 && !isOutsideDeck(c, game));
  const shortCount = short.reduce((n, c) => n + missingCopies(c), 0);
  const shortValue = {};
  short.forEach(c => {
    const currency = c.price_currency || 'USD';
    if (c.price_trend > 0) shortValue[currency] = (shortValue[currency] || 0) + c.price_trend * missingCopies(c);
  });
  const price = money(shortValue);
  const buckets = costBuckets(deck.cards, game);
  const most = Math.max(1, ...buckets.map(b => b.count));
  const basics = main.filter(c => isBasicEnergyOrLand(c, game)).reduce((n, c) => n + c.quantity, 0);
  const unique = main.filter(c => !isOutsideDeck(c, game)).length;

  const line = (ok, text, sub) => (
    <li className={ok ? 'is-ok' : 'is-bad'}>
      {ok ? <CircleCheck size={18} aria-hidden="true" /> : <CircleAlert size={18} aria-hidden="true" />}
      <span><b>{text}</b>{sub && <small>{sub}</small>}</span>
    </li>
  );

  return (
    <div className="deck-side">
      {buckets.length > 0 && (
        <section className="glass-panel deck-curve">
          <h3>{t('deck.cost')}</h3>
          <ul>
            {buckets.map(b => (
              <li key={b.label} aria-label={`${t('deck.costs', { value: b.label })}: ${b.count}`}>
                <b>{b.count || ''}</b>
                <span><i style={{ height: `${(b.count / most) * 100}%` }} /></span>
                <small>{b.label}</small>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="glass-panel deck-ready" id="deck-ready">
        <h3>{t('deck.isReady')}</h3>
        {game === 'riftbound' && <RiotNotice style={{ marginTop: 0 }} />}
        <ul>
          {warnings.length === 0
            ? line(true, t('deck.legalIn', { format: rules.format }))
            : warnings.map((w, i) => <li key={`${w.code}-${i}`} className="is-bad"><CircleAlert size={18} aria-hidden="true" /><span>{ruleWarningText(t, w, rules.format)}</span></li>)}
          {line(!sizeBroken, sizeBroken ? t('deck.sizeOf', { total, count: target }) : t('deck.nCards', { count: total }))}
          {shortCount === 0
            ? line(true, t('deck.hasEvery'))
            : line(false, t('deck.status.short', { count: shortCount }),
              short.slice(0, SHORT_NAMED).map(c => `${missingCopies(c)} ${displayName(c)}`).join(', ') + (short.length > SHORT_NAMED ? ` ${t('deck.andMore', { count: short.length - SHORT_NAMED })}` : ''))}
        </ul>
        {shortCount > 0 && (
          <button type="button" className="btn btn-primary" onClick={onWant} title={t('lists.missingHint')}>
            <Heart size={16} aria-hidden="true" /> {price ? t('deck.wantThemFor', { price }) : t('deck.wantThem')}
          </button>
        )}
      </section>

      <details className="glass-panel deck-numbers" onToggle={(e) => setMore(e.currentTarget.open)}>
        <summary>{t('deck.moreNumbers')}</summary>
        <dl>
          <dt>{t('deck.uniqueCards')}</dt>
          <dd>{game === 'mtg' ? t('deck.titlesCount', { count: unique }) : t('deck.speciesCount', { count: unique })}</dd>
          <dt>{t(game === 'mtg' ? 'deck.basicLands' : 'deck.basicEnergy')}</dt>
          <dd>{t(game === 'mtg' ? 'deck.basicLandsCount' : 'deck.basicEnergyCount', { count: basics })}</dd>
          {(offersSideboard(rules.sideboard) || side.length > 0) && (
            <>
              <dt>{t('deck.sideboardLabel')}</dt>
              <dd>{sideMax > 0 ? t('deck.cardsOfTarget', { total: sideCount, count: sideMax }) : t('deck.sideboardCards', { count: sideCount })}</dd>
            </>
          )}
        </dl>
        {side.length > 0 && <p className="home-note">{t('deck.totalsMainOnly')}</p>}
        {more && <DeckStats activeDeck={deck} deckGame={game} />}
      </details>
    </div>
  );
}
