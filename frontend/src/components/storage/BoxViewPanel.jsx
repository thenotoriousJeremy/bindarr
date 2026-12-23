import { useMemo, useRef } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import BoxMap from '../BoxMap';
import CardImage from '../CardImage';
import CompartmentView from '../CompartmentView';
import PageMenu from './PageMenu';
import { askText } from '../../utils/ask';
import { rowSections, shelfTiles } from '../../utils/boxStrip';
import { getPrintingBadgeLabel } from '../../utils/cardPrinting';
import { displayName } from '../../utils/languages';
import { sortText } from '../../utils/storagePlaces';
import { useElementWidth } from '../../utils/useElementWidth';
import { useFx } from '../../utils/useFx';
import { usePhone } from '../../utils/useMediaQuery';
import { useT } from '../../utils/i18n';

const EMPTY = [];
const TILE = 146; // the narrowest a card is drawn, its gap included

// One set of a row (or the whole row, where nothing divides it), as many cards at a time
// as fit side by side. ‹ and › go on through the row, and from there into the next.
function Shelf({ row, rows, section, cards, cardsOf, slot, onSeek, onOpen, storage, focusEntryId, fade, location, width, phone }) {
  const { t } = useT();
  const { show } = useFx();
  const tiles = useMemo(() => (section ? shelfTiles(cards, section.start, section.end) : EMPTY), [cards, section]);
  const across = phone ? 3 : Math.max(2, Math.floor(width / TILE));
  const size = across * (phone ? 2 : 1);
  const at = Math.max(0, tiles.findLastIndex(tile => tile.slot <= slot));
  const from = Math.floor(at / size) * size;
  const shown = tiles.slice(from, from + size);

  // Where ‹ and › lead: [row, slot], or null at the ends of the box.
  const rowAt = rows.indexOf(row);
  const beside = (step) => {
    for (let i = rowAt + step; rows[i]; i += step) {
      const there = cardsOf(rows[i]);
      if (there.length) return [rows[i].id, step > 0 ? 0 : there.length - 1];
    }
    return null;
  };
  const back = from > 0 ? [row.id, tiles[from - size].slot] : section?.start > 0 ? [row.id, section.start - 1] : beside(-1);
  const on = tiles[from + size] ? [row.id, tiles[from + size].slot] : section && section.end < cards.length ? [row.id, section.end] : beside(1);

  return (
    <section className="glass-panel box-shelf">
      <header>
        <h3>{section?.label ? t('places.inRow', { name: section.label, row: row.display_label }) : row.display_label}</h3>
        <span>{t('places.cards', { count: section?.count || 0 })}{section && `. ${sortText(t, location)}`}</span>
        <button type="button" className="finder-chip" disabled={!back} onClick={() => onSeek(...back)} aria-label={t('compartment.prevCard')}><ArrowLeft size={16} aria-hidden="true" /></button>
        <button type="button" className="finder-chip" disabled={!on} onClick={() => onSeek(...on)} aria-label={t('compartment.nextCard')}><ArrowRight size={16} aria-hidden="true" /></button>
      </header>
      {!section ? <p className="home-note">{t('compartment.emptyRow')}</p> : (
        <ul style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` }}>
          {shown.map(({ card, slot: first, cards: same }) => {
            const ids = same.map(c => c.entry_id);
            const copies = same.reduce((n, c) => n + (c.quantity || 1), 0);
            const picked = storage.selectMode && ids.every(id => storage.selectedIds.has(id));
            const finish = getPrintingBadgeLabel(card.printing, t);
            const out = same.some(c => c.checked_out_qty > 0);
            const press = () => {
              if (storage.longPressFired?.current) { storage.longPressFired.current = false; return; }
              if (!storage.selectMode) { onOpen(ids); return; }
              storage.setSelectedIds(prev => {
                const next = new Set(prev);
                ids.forEach(id => (picked ? next.delete(id) : next.add(id)));
                return next;
              });
            };
            return (
              <li key={card.entry_id}>
                <button type="button" id={`card-${card.entry_id}`} className={`shelf-card${ids.includes(focusEntryId) ? ' focus-flash' : ''}`} aria-pressed={storage.selectMode ? picked : undefined}
                  style={{ opacity: picked ? 1 : fade(card) }} {...storage.pressHandlers?.(card.entry_id)} onClick={press}>
                  <CardImage card={card} alt="" loading="lazy" decoding="async" />
                  {copies > 1 && <span className="shelf-n">×{copies}</span>}
                  <b>{displayName(card)}</b>
                  <span><span>{[card.number && `#${card.number}`, finish].filter(Boolean).join(' ')}</span>{card.price_trend > 0 && <strong>{show(card.price_trend, card.price_currency).text}</strong>}</span>
                  <small>{out ? t('deck.inPlayShort') : t('places.nth', { n: first + 1 })}</small>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// A box: every row of it on top (BoxMap), and below that the part of a row that was
// pressed, laid out side by side (`look` 'shelf') or to flip through ('flip').
export default function BoxViewPanel({
  look, compartments, cardsByCompartment, selectedLoc, setsList, fade,
  activeCompartmentId, boxSeek, boxCursor, setBoxCursor, seekBox,
  handleRenameCompartment, handleSetCapacity, handleRemoveCompartment,
  handleToggleCompartmentLock, openCompartmentRules,
  openCard, openCopies, handleDeleteCard, handleMoveCard,
  focusEntryId, storage,
  moveMode, pickedEntryId, handlePickCard, handlePlaceSlot,
}) {
  const { t } = useT();
  const phone = usePhone();
  const ref = useRef(null);
  const width = useElementWidth(ref);
  const row = compartments.find(c => c.id === activeCompartmentId) || compartments[0];
  const cards = (row && cardsByCompartment.get(row.id)) || EMPTY;
  const sections = useMemo(() => rowSections(cards, selectedLoc.sort_order, setsList), [cards, selectedLoc.sort_order, setsList]);
  if (compartments.length === 0) return <p className="home-note">{t('loc.noCompartments')}</p>;

  const cardsOf = (one) => cardsByCompartment.get(one.id) || EMPTY;
  const asked = boxSeek?.compartmentId === row.id ? boxSeek : null;
  const slot = asked ? Math.max(0, asked.entryId ? cards.findIndex(c => c.entry_id === asked.entryId) : asked.slot) : 0;
  const section = sections.find(s => slot >= s.start && slot < s.end) || sections[sections.length - 1];
  const flip = look === 'flip';
  const activeSlot = flip ? (boxCursor?.compartmentId === row.id ? boxCursor.slot : null) : slot;

  const menuOf = (c) => (
    <PageMenu
      kind="row"
      compartment={c}
      containerLocked={!!selectedLoc.locked}
      canRemove={compartments.length > 1}
      onRename={async () => {
        const newLabel = await askText({ title: t('loc.promptRename', { name: c.display_label }), label: t('loc.renameLabel'), value: c.label || '', optional: true, yes: t('common.save') });
        if (newLabel !== null) handleRenameCompartment(c.id, newLabel);
      }}
      onEditRules={openCompartmentRules}
      onSetCapacity={(capacity) => handleSetCapacity(c.id, capacity)}
      onToggleLock={() => handleToggleCompartmentLock(c.id, !c.locked)}
      onRemove={() => handleRemoveCompartment(c.id)}
    />
  );

  return (
    <div ref={ref} className="box-view">
      <BoxMap
        compartments={compartments}
        cardsByCompartment={cardsByCompartment}
        sortOrder={selectedLoc.sort_order}
        setsList={setsList}
        activeCompartmentId={row.id}
        activeSlot={activeSlot}
        view={!flip && section ? [section.start, section.end] : null}
        menuOf={menuOf}
        onSeek={seekBox}
      />
      {flip ? (
        <section className="glass-panel box-flip">
          <h3>{row.display_label}</h3>
          <CompartmentView
            compartment={row}
            cards={cards}
            fade={fade}
            locationType={selectedLoc.type}
            sortOrder={selectedLoc.sort_order}
            setsList={setsList}
            moveTargets={compartments}
            onCardClick={openCard}
            onDeleteCard={handleDeleteCard}
            onMoveCard={handleMoveCard}
            focusEntryId={focusEntryId}
            selectMode={storage.selectMode}
            selectedIds={storage.selectedIds}
            onCardLongPress={storage.arm}
            onCardToggle={storage.toggleSelect}
            placementMode={moveMode}
            pickedEntryId={pickedEntryId}
            onPickCard={handlePickCard}
            onPlaceSlot={handlePlaceSlot}
            seekTo={asked && !asked.entryId ? asked : null}
            onActiveSlotChange={(compartmentId, at) => setBoxCursor({ compartmentId, slot: at })}
          />
        </section>
      ) : (
        <Shelf row={row} section={section} rows={compartments} cards={cards} cardsOf={cardsOf} slot={slot} onSeek={seekBox} onOpen={openCopies} storage={storage}
          focusEntryId={focusEntryId} fade={fade} location={selectedLoc} width={width} phone={phone} />
      )}
      <p className="home-note">{t(cards.length ? 'places.mapHint' : 'places.mapHintEmpty')}</p>
    </div>
  );
}
