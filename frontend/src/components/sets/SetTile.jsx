import { memo } from 'react';
import { Minus, Plus } from 'lucide-react';
import CardImage from '../CardImage';
import Price from '../Price';
import { PickBox } from '../SelectionBar';
import WishlistHeart from '../WishlistHeart';
import { hasFinishes, printingLabel, printingShort } from '../../utils/cardOptions';
import { usualFinish } from '../../utils/addFlow';
import { displayName } from '../../utils/languages';
import { useT } from '../../utils/i18n';

// What a + does, with the finish it adds where the game has more than one.
const addText = (t, card, finish) => (hasFinishes(card.game) ? t('addFlow.addOne', { name: displayName(card), finish: printingLabel(t, finish, card.game) })
  : t('addFlow.addOnePlain', { name: displayName(card) }));

// How many there are, with − and + around it; "+ Add" while there is none. `printing` null
// is the card itself: + adds its usual finish, − takes any copy.
function Count({ card, printing, count, onAdd, onRemove, always = false }) {
  const { t } = useT();
  const name = displayName(card);
  const finish = printing || usualFinish(card, card.game);
  const addLabel = addText(t, card, finish);
  if (!count && !always) {
    return <button type="button" className="count-add" onClick={() => onAdd(card, finish)} aria-label={addLabel}><Plus size={16} aria-hidden="true" /> <span>{t('common.add')}</span></button>;
  }
  return (
    <span className="count-stepper">
      <button type="button" disabled={!count} onClick={() => onRemove(card, printing)}
        aria-label={printing ? t('addFlow.removeOneFinish', { name, finish: printingLabel(t, printing, card.game) }) : t('addFlow.removeOne', { name })}><Minus size={16} aria-hidden="true" /></button>
      <b>{count}</b>
      <button type="button" onClick={() => onAdd(card, finish)} aria-label={addLabel}><Plus size={16} aria-hidden="true" /></button>
    </span>
  );
}

// One card of a set: in color when there is a copy, gray when not (unless that is off, SetView). In `variants` each
// finish is counted by itself. On a phone there is only room for a +, which says what it
// did; the card opened has the rest. Memoized, with stable callbacks: a press redraws one.
export default memo(function SetTile({ card, variants, phone, selecting, selected, onOpen, onAdd, onRemove, showToast }) {
  const { t } = useT();
  const name = displayName(card);
  const finishes = variants && card.variants.length > 0;
  const usual = usualFinish(card, card.game);
  return (
    <li data-card={card.id} className={`find-tile set-tile${card.owned > 0 ? '' : ' is-missing'}${selected ? ' is-picked' : ''}`}>
      <button type="button" className="find-tile-open" data-open="" aria-pressed={selecting ? selected : undefined} onClick={() => onOpen(card)}>
        <CardImage card={card} alt="" loading="lazy" draggable={false} />
        {selecting && <PickBox on={selected} />}
        <b>{name}</b>
        <span className="find-tile-line"><span>{card.number && `#${card.number}`}</span>{card.price != null && <b><Price value={card.price} currency={card.price_currency} /></b>}</span>
      </button>
      {!selecting && !phone && <WishlistHeart card={{ ...card, name }} showToast={showToast} />}
      {!selecting && (finishes ? card.variants.map(v => (
        <div key={v.printing} className="set-finish">
          <span title={printingLabel(t, v.printing, card.game)}>{printingShort(t, v.printing, card.game)}</span>
          <Count card={card} printing={v.printing} count={v.owned} onAdd={onAdd} onRemove={onRemove} always />
        </div>
      )) : phone ? (
        <div className="find-tile-act">
          {card.owned > 0 && <b className="count-only">×{card.owned}</b>}
          <button type="button" className="set-plus" onClick={() => onAdd(card, usual, true)} aria-label={addText(t, card, usual)}><Plus size={20} aria-hidden="true" /></button>
        </div>
      ) : <div className="find-tile-act"><Count card={card} printing={null} count={card.owned} onAdd={onAdd} onRemove={onRemove} /></div>)}
    </li>
  );
});
