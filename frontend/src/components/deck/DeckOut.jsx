import { useEffect, useMemo, useState } from 'react';
import { Check, CircleAlert, Printer } from 'lucide-react';
import CardImage from '../CardImage';
import CompartmentView from '../CompartmentView';
import { useT } from '../../utils/i18n';
import { useApi } from '../../utils/useApi';
import { fetchJson } from '../../utils/request';
import { sortCardsByOrder } from '../../utils/cardSort';
import { outPlan } from '../../utils/deckView';

// Slot number a stored position encodes (positions are slot * 1000).
const slotOf = (position) => (position ? Math.floor(position / 1000) : null);

// One page or row as it is laid out, the deck's cards in it lit and the ticked
// ones faded. Left out when it cannot be read.
function Layout({ row, rows, done, onToggle }) {
  const { data: setsData } = useApi('/api/sets');
  const setsList = useMemo(() => (Array.isArray(setsData) ? setsData : []), [setsData]);
  const [read, setRead] = useState(null);
  useEffect(() => {
    let current = true;
    Promise.all([
      fetchJson(`/api/locations/${row.location_id}`),
      fetchJson(`/api/locations/${row.location_id}/compartments`),
      fetchJson(`/api/collection?compartment_id=${row.compartment_id}`),
    ]).then(([{ data: loc }, { data: comps }, { data: cards }]) => {
      const compartment = (Array.isArray(comps) ? comps : []).find(c => c.id === row.compartment_id);
      if (current && compartment) setRead({ loc, compartment, cards: Array.isArray(cards) ? cards : [] });
    }).catch((err) => console.error('Failed to load compartment layout', err));
    return () => { current = false; };
  }, [row.location_id, row.compartment_id]);
  if (!read) return null;

  const sortOrder = read.loc.sort_order || 'custom';
  const cards = [...read.cards];
  if (sortOrder === 'custom') cards.sort((a, b) => (a.position || 0) - (b.position || 0));
  else sortCardsByOrder(cards, sortOrder, read.loc.foil_sorting, setsList);
  const ids = rows.flatMap(r => r.parts).map(p => p.entry_id);
  const left = ids.filter(id => !done.has(id));
  return (
    <div className="deck-layout">
      <CompartmentView
        compartment={read.compartment}
        cards={cards}
        locationType={read.loc.type || 'Binder'}
        pageColumns={read.loc.page_columns}
        sortOrder={sortOrder}
        setsList={setsList}
        highlightEntryIds={left}
        pulledEntryIds={ids.filter(id => done.has(id))}
        focusEntryId={left[0]}
        pullMode
        onCardClick={(card) => onToggle(card.entry_id)}
        hideFocusedCardInfo
      />
    </div>
  );
}

// Where a deck's cards are, place by place: to take it out ('out'), to put it
// back ('back'), or only to look ('where'). Nothing changes until `onDone`.
export default function DeckOut({ deck, mode, locations, cards, busy, onDone, onCancel }) {
  const { t } = useT();
  const { places, missing, total, found } = useMemo(() => outPlan(locations), [locations]);
  const [done, setDone] = useState(() => new Set());
  const [shown, setShown] = useState(() => new Set()); // the pages drawn out
  const image = useMemo(() => new Map((cards || []).map(c => [c.id, c])), [cards]);

  const rows = places.flatMap(p => p.rows);
  const has = (row) => row.parts.every(p => done.has(p.entry_id));
  const ticked = rows.flatMap(r => r.parts).reduce((n, p) => n + (done.has(p.entry_id) ? p.take : 0), 0);
  const tick = (list, on) => setDone(prev => {
    const next = new Set(prev);
    list.flatMap(r => r.parts || r).forEach(p => (on ? next.add(p.entry_id) : next.delete(p.entry_id)));
    return next;
  });
  const toggle = (id) => tick([{ entry_id: id }], !done.has(id));
  const showPage = (key) => setShown(prev => { const next = new Set(prev); if (!next.delete(key)) next.add(key); return next; });

  const where = (row) => {
    const slot = slotOf(row.position);
    const at = row.compartment_display && slot ? t('deck.pageAt', { page: row.compartment_display, slot }) : row.compartment_display;
    return at || [row.set_name, row.number && `#${row.number}`].filter(Boolean).join(' · ');
  };

  return (
    <div className="deck-out">
      <div className="cards-head">
        <div className="cards-title">
          <h2>{t({ out: 'deck.outTitle', back: 'deck.backTitle', where: 'deck.whereTitle' }[mode], { name: deck.name })}</h2>
        </div>
        <button type="button" className="finder-link deck-print-off" onClick={onCancel}>{t(mode === 'where' ? 'deck.close' : 'deck.notNow')}</button>
      </div>

      {total > 0 && mode !== 'where' && (
        <div className="deck-progress deck-print-off">
          <b>{t('deck.progress', { done: ticked, total })}</b>
          <span className="home-bar" aria-hidden="true"><i style={{ width: `${(ticked / total) * 100}%` }} /></span>
          <span>{t(mode === 'back' ? 'deck.toPutBack' : 'deck.toFind', { count: found - ticked })}</span>
        </div>
      )}

      <div className="deck-out-columns">
        <div>
          {!places.length && <p className="home-note">{t('deck.nothingToMove')}</p>}
          {places.map(place => {
            const all = place.rows.every(has);
            const pages = [...new Map(place.rows.filter(r => r.compartment_id).map(r => [r.compartment_id, r])).values()];
            return (
              <section key={place.key} className="glass-panel">
                <header>
                  <h3>{place.id ? place.name : t('bulk.unassignedPile')}</h3>
                  <span>{t('deck.nCards', { count: place.count })}</span>
                  <button type="button" className="finder-link deck-print-off" onClick={() => tick(place.rows, !all)}>
                    {t(all ? 'deck.untickAll' : place.type === 'Deck Box' ? 'deck.takeBox' : 'deck.tickAll')}
                  </button>
                </header>
                <ul>
                  {place.rows.map(row => (
                    <li key={row.entry_id}>
                      <label>
                        <input type="checkbox" checked={has(row)} onChange={() => tick([row], !has(row))} />
                        <CardImage card={image.get(row.card_id)} alt="" loading="lazy" />
                        <span><b>{row.card_name}</b><small>{where(row)}</small></span>
                        <b>×{row.take}</b>
                      </label>
                    </li>
                  ))}
                </ul>
                {pages.map(page => (
                  <div key={page.compartment_id} className="deck-print-off">
                    <button type="button" className="finder-link" aria-expanded={shown.has(page.compartment_id)} onClick={() => showPage(page.compartment_id)}>
                      {t(shown.has(page.compartment_id) ? 'deck.hidePage' : 'deck.showPage', { page: page.compartment_display })}
                    </button>
                    {shown.has(page.compartment_id) && <Layout row={page} rows={place.rows.filter(r => r.compartment_id === page.compartment_id)} done={done} onToggle={toggle} />}
                  </div>
                ))}
              </section>
            );
          })}
        </div>

        <aside>
          {missing.length > 0 && (
            <section className="glass-panel">
              <h3>{t('deck.stillMissing')}</h3>
              <p className="home-note">{t('deck.stillMissingBody')}</p>
              <ul className="deck-missing">
                {missing.map(card => (
                  <li key={card.card_id}>
                    <CircleAlert size={18} aria-hidden="true" />
                    <span><b>{card.name}</b><small>{t('deck.nMore', { count: card.count })}</small></span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="glass-panel deck-print-off">
            {mode !== 'where' && <p>{t(mode === 'out' ? 'deck.outNote' : 'deck.backNote', { name: deck.name })}</p>}
            {mode !== 'where' && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onDone(missing.length > 0)}>
                <Check size={16} aria-hidden="true" /> {t(mode === 'out' ? 'deck.haveAll' : 'deck.allBack')}
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
              <Printer size={16} aria-hidden="true" /> {t('deck.printList')}
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}
