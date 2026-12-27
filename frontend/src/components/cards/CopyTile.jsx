import { memo } from 'react';
import { Minus, Plus, Star } from 'lucide-react';
import CardImage from '../CardImage';
import Price from '../Price';
import { PickBox } from '../SelectionBar';
import { getCardDisplayName } from '../../utils/langHelper';
import { COPY_FLAGS, conditionLabel, conditionShort, printingLabel, printingShort } from '../../utils/cardOptions';
import { getFoilOverlayClass } from '../../utils/cardPrinting';
import { showsWorth } from '../../utils/games';
import { getCardRarityBorder } from '../../utils/cardRarity';
import { formatCount } from '../../utils/translate';
import { onActivateKey } from '../../utils/a11y';

const counted = (counts, say) => Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([value, n]) => `${n} ${say(value)}`).join(', ');

// The one label a picture has: of those that apply the first, as what is unusual about a
// copy matters in this order. The card's panel shows them all. `filing` is off where no
// container is kept, or every card is one that isn't put away.
function labelOf(t, item, filing) {
  if (item.checked_out_qty > 0) return t('cards.label.out');
  if (item.grader && item.grader !== 'Raw') return `${item.grader} ${item.grade ?? ''}`.trim();
  if (filing && item.location_id == null) return t('cards.unsorted');
  const flag = COPY_FLAGS.find(f => (item.stack ? item.stack.flags[f] : Number(item[f])));
  if (flag) return t(`copyFlag.${flag}`);
  return (item.stack ? item.stack.trade : Number(item.is_trade)) ? t('cards.trade') : null;
}

// One card in pictures: how many in the corner, then its number, what is not usual about
// the copies and what each is worth. Memoized, and every prop is either the row itself, a
// boolean, a number, a string or a stable callback, so a render of the list around it skips
// it entirely. Every tile is as high as the others (VirtualGrid), so no line wraps. While
// cards are picked, a stack says how many of its copies are, with − and + for fewer or more.
export const CollectionTile = memo(function CollectionTile({ item, open, selectedCount, selectMode, filing, onActivate, onStep, pressHandlers, t }) {
  const { stack } = item;
  const printing = stack?.mixedPrinting ? stack.dominantPrinting : item.printing;
  const foil = getFoilOverlayClass(printing);
  const total = item.member_ids ? item.member_ids.length : 1;
  const picked = selectedCount > 0;
  const label = labelOf(t, item, filing);
  const slab = item.grader && item.grader !== 'Raw';
  const price = stack?.mixedPrinting ? stack.dominantPrice : item.price_trend;
  const about = [
    item.number && `#${item.number}`,
    stack?.mixedPrinting ? counted(stack.printings, p => printingShort(t, p, item.game)) : printing !== 'Normal' && printingShort(t, printing, item.game),
    stack?.mixedCondition ? counted(stack.conditions, c => conditionShort(t, c)) : !slab && item.condition !== 'Near Mint' && conditionShort(t, item.condition),
  ].filter(Boolean).join(' · ');
  return (
    <div
      className={`find-tile copy-tile${open ? ' is-open' : ''}${picked ? ' is-picked' : ''}`}
      data-card={item.entry_id} data-open=""
      aria-current={open ? 'true' : undefined}
      role="button" tabIndex={0} aria-pressed={selectMode ? (picked && selectedCount < total ? 'mixed' : picked) : undefined}
      onClick={(e) => onActivate(item, e)} onKeyDown={onActivateKey((e) => onActivate(item, e))}
      {...pressHandlers(item.entry_id)}
    >
      <div className="copy-tile-picture tilt-card-wrapper" style={getCardRarityBorder(item.rarity)}>
        <CardImage card={item} loading="lazy" draggable={false} />
        {foil && <div className={foil} />}
        {label && !(picked && total > 1) && <span className="copy-tile-label">{label}</span>}
        {selectMode && <PickBox on={picked} partly={selectedCount < total} />}
        {picked && total > 1 && (
          <span className="copy-tile-part">
            <button type="button" aria-label={t('stack.selectFewer')} onClick={(e) => { e.stopPropagation(); onStep(item, -1); }}><Minus size={14} aria-hidden="true" /></button>
            <b>{t('pick.of', { count: selectedCount, total })}</b>
            <button type="button" aria-label={t('stack.selectMore')} disabled={selectedCount >= total} onClick={(e) => { e.stopPropagation(); onStep(item, 1); }}><Plus size={14} aria-hidden="true" /></button>
          </span>
        )}
      </div>
      {item.quantity > 1 && <span className="copy-tile-n">{`×${formatCount(item.quantity)}`}</span>}
      <b>{getCardDisplayName(item.name, item.language, item.printed_name)}</b>
      <span className="copy-tile-set">{item.set_name}</span>
      <span className="find-tile-line">
        <span title={about}>{(stack ? stack.favorite : Number(item.favorite)) ? <Star size={13} fill="currentColor" role="img" aria-label={t('panel.favorite')} /> : null}{about}</span>
        {showsWorth(item.game, price) && <b><Price value={price} currency={item.price_currency} /></b>}
      </span>
    </div>
  );
});

// One line of the list: the card, what kind of copy it is, where it is, what each is worth
// and how many there are, with −/+ to have one fewer or one more. A slab is one copy, so it
// has neither. `place` says where it is, in two lines: the container, and where in it. On a phone the kind and the place are under the name (cards.css).
export const CollectionRow = memo(function CollectionRow({ item, open: isOpen, place, priced, selectedCount, selectMode, onActivate, onQuantity, pressHandlers, t }) {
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
  const slab = !!item.grader && item.grader !== 'Raw';
  const kind = slab ? `${item.grader} ${item.grade ?? ''}`.trim() : conditions;
  const [box, inside] = place.split('\n');
  const where = place.replace('\n', ', ');
  const open = { onClick: (e) => onActivate(item, e), onKeyDown: onActivateKey((e) => onActivate(item, e)), ...pressHandlers(item.entry_id) };
  return (
    <tr data-card={item.entry_id} className={selected ? 'on' : isOpen ? 'is-open' : undefined}>
      <td>
        <div className="copy-card">
          {selectMode && (
            <input type="checkbox" checked={selected} ref={(el) => { if (el) el.indeterminate = selectedCount > 0 && !selected; }} onChange={(e) => onActivate(item, e)} aria-label={name} />
          )}
          <div role="button" tabIndex={-1} {...open} className="copy-picture" style={getCardRarityBorder(item.rarity)}>
            <CardImage card={item} className="collection-row-thumbnail" loading="lazy" draggable={false} />
            {foilClass && <div className={foilClass} />}
          </div>
          <div>
            <b role="button" tabIndex={0} data-open="" {...open}>{name}</b>
            <span>{item.set_name} · #{item.number}</span>
            <span className="copy-more">{[finishes, kind].filter(Boolean).join(', ')}</span>
            <span className="copy-more">{where}</span>
          </div>
        </div>
      </td>
      <td className="copy-wide">{finishes || kind}{finishes && <span>{kind}</span>}</td>
      <td className="copy-wide" title={where}>{box}{inside && <span>{inside}</span>}</td>
      {priced && <td className="cards-num">{showsWorth(item.game, item.price_trend) && <Price value={item.price_trend} currency={item.price_currency} />}</td>}
      <td className="cards-num">
        {slab || selectMode ? <span className="count-only">×{item.quantity}</span> : (
          <span className="count-stepper">
            <button type="button" onClick={() => onQuantity(item, item.quantity - 1)} aria-label={t('addFlow.removeOne', { name })}><Minus size={16} aria-hidden="true" /></button>
            <b>{item.quantity}</b>
            <button type="button" onClick={() => onQuantity(item, item.quantity + 1)} aria-label={t('finder.addOneMore', { name })}><Plus size={16} aria-hidden="true" /></button>
          </span>
        )}
      </td>
    </tr>
  );
});
