import { memo } from 'react';
import { Minus, Plus } from 'lucide-react';
import CardImage from '../CardImage';
import Price from '../Price';
import { getCardDisplayName } from '../../utils/langHelper';
import { COPY_FLAGS, conditionLabel, conditionShort, printingLabel } from '../../utils/cardOptions';
import { getPrintingBadgeLabel, getPrintingBadgeStyle, getFoilOverlayClass } from '../../utils/cardPrinting';
import { getCardRarityBorder, getRarityBadgeLabel, getRarityBadgeStyle } from '../../utils/cardRarity';
import { stackExtras } from '../../utils/stackTiles';
import { onActivateKey } from '../../utils/a11y';

const smallBadge = { fontSize: '0.6rem', fontWeight: 800, padding: '2px 5px', borderRadius: '3px', textTransform: 'uppercase' };

// One gallery tile. Memoized, and every prop is either the row itself, a
// boolean, a number, a string or a stable callback, so a render of the list
// around it skips it entirely. A stacked tile that holds copies of more than one
// finish or condition says so ("+1 FOIL", "MIX") instead of wearing its first
// copy's badges for all of them; in select mode it shows how many of its copies
// are chosen, with −/+ to choose fewer or more.
export const CollectionTile = memo(function CollectionTile({ item, open, selectedCount, selectMode, onActivate, onStep, pressHandlers, tagColors, t }) {
  // A mixed stack looks like most of its copies; the rest are on the badges.
  const mixedFinish = item.stack && item.stack.mixedPrinting;
  const shownPrinting = mixedFinish ? item.stack.dominantPrinting : item.printing;
  const foilClass = getFoilOverlayClass(shownPrinting);
  const total = item.member_ids ? item.member_ids.length : 1;
  const selected = selectedCount > 0 && selectedCount >= total;
  const partly = selectedCount > 0 && selectedCount < total;
  const extras = stackExtras(item.stack);
  const mixedCondition = item.stack && item.stack.mixedCondition;
  const flags = COPY_FLAGS.filter(f => (item.stack ? item.stack.flags[f] : Number(item[f])));
  return (
    <div
      className={`tcg-card tilt-card-wrapper${open ? ' is-open' : ''}`}
      aria-current={open ? 'true' : undefined}
      style={{ cursor: 'pointer', touchAction: 'pan-y' }}
      role="button" tabIndex={0} aria-pressed={selectMode ? selected : undefined}
      onClick={(e) => onActivate(item, e)} onKeyDown={onActivateKey((e) => onActivate(item, e))}
      {...pressHandlers(item.entry_id)}
    >
      <div className="tcg-card-inner" style={{
        ...getCardRarityBorder(item.rarity),
        ...(selected ? { outline: '3px solid var(--accent-red)', outlineOffset: '2px' } : {}),
        ...(partly ? { outline: '3px dashed var(--accent-red)', outlineOffset: '2px' } : {}),
      }}>
        {selectMode && (
          <div style={{ position: 'absolute', top: '6px', right: '6px', zIndex: 20, minWidth: '22px', height: '22px', borderRadius: '11px', padding: '0 5px', background: selectedCount ? 'var(--accent-red)' : 'rgba(0,0,0,0.6)', border: '2px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-strong)', fontSize: '0.72rem', fontWeight: 900 }}>
            {partly ? `${selectedCount}/${total}` : selected ? '✓' : ''}
          </div>
        )}
        {selectMode && selectedCount > 0 && total > 1 && (
          <div style={{ position: 'absolute', top: '34px', right: '6px', zIndex: 20, display: 'flex', flexDirection: 'column', gap: '3px' }}>
            <button type="button" className="btn btn-secondary btn-icon-only" aria-label={t('stack.selectMore')} disabled={selectedCount >= total}
              onClick={(e) => { e.stopPropagation(); onStep(item, 1); }} style={{ width: 22, height: 22, padding: 0 }}><Plus size={11} /></button>
            <button type="button" className="btn btn-secondary btn-icon-only" aria-label={t('stack.selectFewer')}
              onClick={(e) => { e.stopPropagation(); onStep(item, -1); }} style={{ width: 22, height: 22, padding: 0 }}><Minus size={11} /></button>
          </div>
        )}
        {!selectMode && tagColors && (
          <div aria-hidden="true" style={{ position: 'absolute', top: '8px', right: '8px', zIndex: 15, display: 'flex', gap: '3px' }}>
            {tagColors.split(',').slice(0, 4).map((color, i) => (
              <span key={i} style={{ width: 9, height: 9, borderRadius: '50%', background: color, border: '1px solid rgba(0,0,0,0.4)' }} />
            ))}
          </div>
        )}
        <CardImage card={item} className="tcg-card-image" loading="lazy" draggable={false} />
        {foilClass && (
          <div className={foilClass} style={{ borderRadius: 'var(--radius-sm)' }} />
        )}
        {item.quantity > 1 && (
          <div className="tcg-card-quantity-tag">x{item.quantity}</div>
        )}

        {/* Rarity badge (shared tier system, matches Storage view) */}
        <span style={{
          position: 'absolute', top: '6px', left: '6px', fontSize: '0.55rem', fontWeight: 900, padding: '2px 4px',
          borderRadius: '3px', zIndex: 10, textTransform: 'uppercase', letterSpacing: '0.5px', boxShadow: '0 1px 3px rgba(0,0,0,0.5)',
          ...getRarityBadgeStyle(item.rarity)
        }}>
          {getRarityBadgeLabel(item.rarity)}
        </span>

        {/* Overlay Tags */}
        <div style={{ position: 'absolute', bottom: '6px', left: '6px', right: '6px', display: 'flex', justifyContent: 'space-between', gap: '4px', pointerEvents: 'none', flexWrap: 'wrap' }}>
          {/* One badge in this slot, not two: a slab's grade replaces the
              condition rather than sitting beside it, because they answer
              the same question and the grader's answer is the one that
              counts. A stack of several conditions says "mixed". */}
          {item.grader && item.grader !== 'Raw' ? (
            <span style={{ ...smallBadge, background: 'rgba(250, 204, 21, 0.9)', color: '#1a1a1a', border: '1px solid rgba(255, 255, 255, 0.25)' }}>
              {item.grader}{item.grade != null ? ` ${item.grade}` : ''}
            </span>
          ) : (
            <span title={mixedCondition ? Object.entries(item.stack.conditions).map(([c, n]) => `${n} ${conditionShort(t, c)}`).join(' · ') : undefined}
              style={{ ...smallBadge, background: 'rgba(0, 0, 0, 0.75)', color: 'var(--text-strong)', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
              {mixedCondition ? t('stack.mixedBadge') : conditionShort(t, item.condition)}
            </span>
          )}
          <span style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {flags.map(f => (
              <span key={f} style={{ ...smallBadge, background: f === 'proxy' ? 'rgba(239, 68, 68, 0.85)' : 'rgba(0,0,0,0.75)', color: '#fff', border: '1px solid rgba(255,255,255,0.15)' }}>
                {t(`copyFlag.short.${f}`)}
              </span>
            ))}
            {shownPrinting !== 'Normal' && (
              <span style={{ ...smallBadge, ...getPrintingBadgeStyle(shownPrinting), border: '1px solid rgba(255, 255, 255, 0.2)' }}>
                {getPrintingBadgeLabel(shownPrinting, t, item.game)}
              </span>
            )}
            {extras.map(({ printing, count }) => (
              <span key={printing} style={{ ...smallBadge, ...getPrintingBadgeStyle(printing), border: '1px solid rgba(255, 255, 255, 0.2)' }}>
                +{count} {getPrintingBadgeLabel(printing, t, item.game) || t('sets.normalBadge')}
              </span>
            ))}
          </span>
        </div>
      </div>
      <div className="tcg-card-info">
        <div className="tcg-card-name">{getCardDisplayName(item.name, item.language, item.printed_name)}</div>
        {/* One line, like the name above it: every tile is then the same
            height, which is what lets the grid mount only the rows in view. */}
        <div className="tcg-card-meta tcg-card-meta-single">
          <span style={{ fontSize: '0.7rem' }}>{item.set_name} • #{item.number}</span>
          <span className="tcg-card-price"><Price value={mixedFinish ? item.stack.dominantPrice : item.price_trend} currency={item.price_currency} /></span>
        </div>
      </div>
    </div>
  );
});

// One line of the list: the card, what kind of copy it is, where it is, what each is worth
// and how many there are, with −/+ to have one fewer or one more. A slab is one copy, so it
// has neither. `place` says where it is, in two lines: the container, and where in it. On a phone the kind and the place are under the name (cards.css).
export const CollectionRow = memo(function CollectionRow({ item, open: isOpen, place, selectedCount, selectMode, onActivate, onQuantity, pressHandlers, t }) {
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
    <tr className={selected ? 'on' : isOpen ? 'is-open' : undefined}>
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
            <b role="button" tabIndex={0} {...open}>{name}</b>
            <span>{item.set_name} · #{item.number}</span>
            <span className="copy-more">{finishes}, {kind}</span>
            <span className="copy-more">{where}</span>
          </div>
        </div>
      </td>
      <td className="copy-wide">{finishes}<span>{kind}</span></td>
      <td className="copy-wide" title={where}>{box}{inside && <span>{inside}</span>}</td>
      <td className="cards-num"><Price value={item.price_trend} currency={item.price_currency} /></td>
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
