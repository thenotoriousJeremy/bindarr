import CardImage from '../CardImage';
import { priceText } from '../../utils/formatPrice';
import { formatCount } from '../../utils/translate';
import { balanceAt, itemDetails, nameOf, worthOf } from '../../utils/tradeView';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';

// Pieces the Trades pages share.

export const Face = ({ name }) => <span className="trade-face" aria-hidden="true">{[...String(name || '?').trim()][0]?.toLocaleUpperCase() || '?'}</span>;

// One thing of a trade, small. A sealed product has a picture address or none.
export function Picture({ item }) {
  const what = item.item_snapshot || item;
  if ((item.item_type || item.type) !== 'sealed') return <CardImage className="trade-pic" card={what} alt="" loading="lazy" draggable={false} />;
  return what.image_url ? <img className="trade-pic is-sealed" src={what.image_url} alt="" loading="lazy" /> : <span className="trade-pic is-sealed" aria-hidden="true" />;
}

const SHOWN = 3;
// The first few things of a side, and how many more there are.
export function Pictures({ items }) {
  return (
    <span className="trade-pics">
      {items.slice(0, SHOWN).map((item, i) => <Picture key={i} item={item} />)}
      {items.length > SHOWN && <small>+{formatCount(items.length - SHOWN)}</small>}
    </span>
  );
}

// One line of a side: what it is, what it is worth, and what can be done with it.
export function TradeLine({ item, more = [], onOpen, children }) {
  const { t } = useT();
  const { show, currency } = useFx();
  const worth = worthOf(item, currency);
  const copies = Number(item.quantity) || 1;
  const name = nameOf(item) || t('transfer.unknownItem');
  const title = copies > 1 ? t('transfer.quantityTimes', { count: copies, item: name }) : name;
  const says = <><b>{title}</b><small>{[...itemDetails(t, item), ...more].filter(Boolean).join(' · ')}</small></>;
  return (
    <li className="trade-line">
      <Picture item={item} />
      {onOpen ? <button type="button" onClick={onOpen} aria-label={t('transfer.viewDetails', { item: name })}>{says}</button> : <span>{says}</span>}
      <span className="trade-price">{worth ? show(worth.amount * copies, worth.currency).text : <small>{t('trades.noPrice')}</small>}</span>
      {children}
    </li>
  );
}

const sumText = (side) => (side.total == null ? '' : priceText(side.total, side.currency));

// A side of a trade: its name, what it comes to, and its lines.
export function TradeSide({ title, side, className = '', children }) {
  return (
    <section className={`glass-panel trade-side ${className}`}>
      <header><h2>{title}</h2>{side && <b>{sumText(side)}</b>}</header>
      {children}
    </section>
  );
}

// Both sides on a scale, and whose favor it is in. `sum` is utils/tradeView weigh.
export function Balance({ sum, name }) {
  const { t } = useT();
  const { ahead, missing, currency } = sum;
  const amount = ahead != null && priceText(Math.abs(ahead), currency);
  return (
    <div className="trade-balance">
      <p>
        <span>{t('trades.give')} {sumText(sum.give)}</span>
        <b>{ahead == null ? '' : ahead === 0 ? t('trades.even') : ahead > 0 ? t('trades.yourFavor', { amount }) : t(name ? 'trades.theirFavor' : 'trades.nobodyFavor', { amount, name })}</b>
        <span>{t('trades.get')} {sumText(sum.get)}</span>
      </p>
      <div aria-hidden="true"><i style={{ left: `${balanceAt(sum)}%` }} /></div>
      {missing > 0 && <small>{t('trades.missing', { count: missing })}</small>}
    </div>
  );
}
