import { Minus, Plus, Trash2 } from 'lucide-react';
import CardImage from '../CardImage';
import { conditionLabel, printingShort } from '../../utils/cardOptions';
import { displayName, isEnglish, langLabel, setReference } from '../../utils/languages';
import { totalPrices } from '../../utils/convertPrice';
import { priceText } from '../../utils/formatPrice';
import { placeText } from '../../utils/finder';
import { amountsOf, copiesOf } from '../../utils/numberRun';
import { isSlab, slabName } from '../../utils/slab';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';

// What these lines are worth, in the user's currency: '' until it is known.
function useWorth(values) {
  const { fx, currency } = useFx();
  return (rows) => {
    const sum = totalPrices(amountsOf(rows, values), currency, fx);
    return sum.total > 0 ? priceText(sum.total, sum.currency) : '';
  };
}

// "8 cards, $4.05"
export function AddedTotal({ rows, values }) {
  const { t } = useT();
  const worth = useWorth(values)(rows);
  const count = copiesOf(rows);
  if (!count) return null;
  return <span className="added-total">{worth ? t('added.total', { count, value: worth }) : t('cards.nCards', { count })}</span>;
}

// The cards that went in since a page was opened, newest first, each with its copies to
// count up or down. `rows` are utils/numberRun.js'. With `numbers`, a line starts with what
// was typed for it; else the number stands with the rest. `onOpen(row)` opens its copies.
// A slab is not counted but only taken out again, and `beside(row)` is what else its line has.
export default function AddedList({ rows, values, numbers = false, less = 'addFlow.removeOne', more = 'finder.addOneMore', onLess, onMore, onOpen, beside, disabled = false }) {
  const { t } = useT();
  const worthOf = useWorth(values);
  return (
    <ul className={`added-list${numbers ? ' added-list--numbers' : ''}`}>
      {rows.map(row => {
        const { card, copy } = row;
        const name = displayName(card);
        const count = row.ids.length;
        const place = values.get(row.ids.at(-1))?.place;
        const slab = isSlab(copy);
        const about = [
          slab && slabName(copy.grader, copy.grade), printingShort(t, copy.printing, card.game), !slab && copy.condition && conditionLabel(t, copy.condition),
          copy.language && !isEnglish(copy.language) && langLabel(copy.language), place && placeText(t, place),
        ].filter(Boolean).join(' · ');
        const body = (
          <>
            <CardImage card={card} alt="" loading="lazy" />
            <span>
              <b>{name}</b>
              <small><span className="added-ref">{numbers ? `#${card.number}` : setReference(card)} · </span>{about}</small>
            </span>
          </>
        );
        return (
          <li key={row.key}>
            {numbers && <b className="added-typed">{row.typed}{count > 1 && ` x${count}`}</b>}
            {onOpen ? <button type="button" className="added-card" onClick={() => onOpen(row)}>{body}</button> : <span className="added-card">{body}</span>}
            <span className="added-worth">{worthOf([row])}</span>
            {beside && <span className="added-beside">{beside(row)}</span>}
            {slab ? <button type="button" className="finder-tool" disabled={disabled} onClick={() => onLess(row)} aria-label={t(less, { name })} title={t(less, { name })}><Trash2 size={18} aria-hidden="true" /></button> : (
              <span className="count-stepper">
                <button type="button" disabled={disabled} onClick={() => onLess(row)} aria-label={t(less, { name })}><Minus size={16} aria-hidden="true" /></button>
                <b>{count}</b>
                <button type="button" disabled={disabled} onClick={() => onMore(row)} aria-label={t(more, { name })}><Plus size={16} aria-hidden="true" /></button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
