import { Suspense, useState } from 'react';
import { lazyWithReload } from '../../utils/lazyWithReload';
import { conditionLabel } from '../../utils/cardOptions';
import { priceText } from '../../utils/formatPrice';
import { gameOfCard, showsWorth } from '../../utils/games';
import { notListed, priceSource } from '../../utils/marketplaceLinks';
import { loadStoredUser } from '../../utils/storedUser';
import { historyUrl } from '../../utils/valueTimeline';
import { fillParts } from '../../utils/translate';
import { useApi } from '../../utils/useApi';
import { useFx } from '../../utils/useFx';
import { valueSource } from '../../utils/valueFetch';
import { useT } from '../../utils/i18n';
import { conditionFactor, valuationOf } from '../../../../shared/copyAttributes.mjs';

const PriceAreaChart = lazyWithReload(() => import('../charts/PriceAreaChart'));

// Where a value came from: the price service by name, linked, or the word it was stored with.
function sourceLabel(id) {
  const known = valueSource(id);
  return known ? <a key="source" href={known.url} target="_blank" rel="noopener noreferrer">{known.name}</a> : id;
}

// The line naming the price's marketplace. WhatTrack's is linked, and says whether the
// price comes from sales or is an estimate.
function marketLabel(t, from) {
  if (!from) return t('panel.market');
  if (!from.url) return t(from.english ? 'panel.marketAtEnglish' : 'panel.marketAt', { source: from.name });
  return fillParts(t(from.estimate ? 'panel.marketEstimate' : 'panel.marketUkSales'), {
    source: <a key="source" href={from.url} target="_blank" rel="noopener noreferrer">{from.name}</a>,
  });
}

// What the card fetches and how that moved, what was paid for the copies, and what is up
// on them. `price` is the market's for the finish shown; `rows` are the copies, if any. Of a
// game nobody prices, only what was paid and a value set on a copy are left to say.
export default function CardPrices({ card, price, rows }) {
  const { t, locale } = useT();
  const { show, currency } = useFx();
  const [range, setRange] = useState('30d');
  const priced = showsWorth(gameOfCard(card), price);
  const { data, loading, error } = useApi(priced ? historyUrl(card.card_id || card.id, range) : null);
  const points = (data?.data || []).map(d => ({ ...d, ts: new Date(d.recorded_at).getTime() }));
  const enough = points.length > 1 && !data?.insufficientHistory;
  const day = (at) => new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric' });

  const from = priceSource(card);
  const owned = rows || [];
  const paid = owned.filter(row => row.purchase_price != null && row.purchase_price !== '');
  const paidSum = paid.reduce((sum, row) => sum + Number(row.purchase_price), 0);
  const worthOf = (list) => list.reduce((sum, row) => sum + show(Number(row.price_trend) || 0, row.price_currency).amount, 0);
  const gain = worthOf(paid) - paidSum;
  const same = Math.abs(gain) < 0.005;
  const alike = paid.every(row => Number(row.purchase_price) === Number(paid[0].purchase_price));

  // Why a copy is worth something else than the card. Every source quotes a Near Mint card
  // that nobody graded; for others there is the value set on the copy, or the owner's
  // discount by condition, or the price stands and this says what it is for.
  const valuation = valuationOf(loadStoredUser());
  const [one] = owned;
  const graded = one?.grader && one.grader !== 'Raw';
  const off = one && valuation.byCondition && !graded && one.condition && one.condition !== 'Near Mint' ? Math.round((1 - conditionFactor(one.condition, valuation.factors)) * 100) : 0;
  const why = !one || owned.length > 1 ? null
    : Number(one.proxy) ? t('copyFlag.proxyHint')
      : one.market_value > 0 ? (one.market_value_source && one.market_value_source !== 'manual'
        ? fillParts(t(graded ? 'inspector.valueFromProvider' : 'inspector.valueFromSource'), { source: sourceLabel(one.market_value_source) })
        : t('inspector.valueFromYou'))
        : graded ? t('inspector.priceRawOnly')
          : off > 0 ? t('inspector.valuedAt', { price: show(one.price_trend, one.price_currency).text, pct: off, condition: conditionLabel(t, one.condition) })
            : one.condition && one.condition !== 'Near Mint' && !valuation.byCondition ? t('inspector.priceNearMintOnly', { condition: conditionLabel(t, one.condition) }) : null;

  return (
    <>
      {enough && (
        <figure className="card-chart">
          <div><Suspense fallback={null}><PriceAreaChart data={points} currency={card.price_currency} /></Suspense></div>
          <figcaption><span>{day(points[0].recorded_at)}</span><span>{day(points.at(-1).recorded_at)}</span></figcaption>
        </figure>
      )}
      {priced && !enough && <p className="add-hint">{loading ? t('common.loading') : t(error ? 'panel.noHistory' : 'priceHistory.insufficient')}</p>}
      {priced && (
        <div className="card-ranges" role="group" aria-label={t('priceHistory.title')}>
          {['30d', 'all'].map(key => <button key={key} type="button" className="finder-link" aria-pressed={range === key} onClick={() => setRange(key)}>{t(`home.period.${key}`)}</button>)}
        </div>
      )}
      <dl className="card-facts">
        {priced && <div><dt>{marketLabel(t, from)}</dt><dd>{price > 0 ? show(price, card.price_currency).text : t('panel.noPrice')}</dd></div>}
        {owned.length > 0 && worthOf(owned) !== show(price * owned.length, card.price_currency).amount && (
          <div><dt>{t('panel.yours', { count: owned.length })}</dt><dd>{priceText(worthOf(owned), currency)}</dd></div>
        )}
        {owned.length > 0 && (
          <div><dt>{t('panel.paid')}</dt><dd>{!paid.length ? t('panel.unsaid') : alike && paid.length > 1 ? t('panel.each', { price: priceText(paid[0].purchase_price) }) : priceText(paidSum)}</dd></div>
        )}
        {paid.length > 0 && (
          <div><dt>{t('panel.gain', { count: paid.length })}</dt><dd className={same ? undefined : gain < 0 ? 'home-down' : 'home-up'}>{same ? '' : gain < 0 ? '−' : '+'}{priceText(Math.abs(gain), currency)}</dd></div>
        )}
      </dl>
      {why && <p className="add-hint">{why}</p>}
      {!(price > 0) && notListed(card) && <p className="add-hint">{t('panel.notListed')}</p>}
    </>
  );
}
