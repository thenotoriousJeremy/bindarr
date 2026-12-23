import { useCallback, useEffect, useState } from 'react';
import { Check, MapPin } from 'lucide-react';
import CardImage from '../CardImage';
import PlaceIcon from './PlaceIcon';
import { layoutPockets, pageColumns } from '../../utils/binderLayout';
import { conditionLabel, isBinderType, printingLabel } from '../../utils/cardOptions';
import { failureText } from '../../utils/apiError';
import { displayName } from '../../utils/languages';
import { LEGACY_GAME, takesGame } from '../../utils/games';
import { fileAsShown } from '../../utils/pockets';
import { fetchJson, sendJson } from '../../utils/request';
import { STORAGE_FIELDS } from '../../utils/storageQueries';
import { useApi } from '../../utils/useApi';
import { useT } from '../../utils/i18n';

const AHEAD = 7; // cards shown as next up

// "151 #143, Reverse, Lightly Played"
function cardLine(t, card) {
  return [`${card.set_name || ''}${card.number ? ` #${card.number}` : ''}`.trim(), card.printing && card.printing !== 'Normal' && printingLabel(t, card.printing, card.game),
    card.grader && card.grader !== 'Raw' ? `${card.grader} ${card.grade || ''}`.trim() : card.condition && conditionLabel(t, card.condition)].filter(Boolean).join(', ');
}

// The page a card goes on, small, with its pocket marked. A pocket that is taken means the
// cards from there on move up one, as they do in the binder.
function MiniPage({ place, page, spot, entryId }) {
  const { data } = useApi(`put-page:${spot.compartment_id}:${entryId}`, async ({ signal }) => ({
    of: spot.compartment_id,
    cards: (await fetchJson(`/api/collection?compartment_id=${spot.compartment_id}&${STORAGE_FIELDS}`, { signal })).data.filter(c => c.entry_id !== entryId),
  }));
  const slot = Math.floor(spot.position / 1000);
  if (data?.of !== spot.compartment_id) return <div className="put-page" aria-hidden="true" />;
  const { capacity, display_label: name } = page;
  const pockets = layoutPockets([...data.cards].sort((a, b) => a.position - b.position), capacity, !!place.allow_stacking);
  pockets.splice(slot - 1, pockets[slot - 1] ? 0 : 1, 'here');
  return (
    <figure className="put-page">
      <div style={{ gridTemplateColumns: `repeat(${pageColumns(capacity, place.page_columns)}, 1fr)` }} aria-hidden="true">
        {pockets.slice(0, Math.max(capacity, slot)).map((card, i) => (card === 'here' ? <b key={i}>{slot}</b> : card ? <CardImage key={i} card={card} alt="" /> : <i key={i} />))}
      </div>
      <figcaption>{name}</figcaption>
    </figure>
  );
}

// In a row: the card it goes behind and the one it goes in front of.
function Between({ spot }) {
  return (
    <div className="put-between" aria-hidden="true">
      {spot.after ? <CardImage card={spot.after} alt="" /> : <i />}
      <b>{Math.floor(spot.position / 1000)}</b>
      {spot.before ? <CardImage card={spot.before} alt="" /> : <i />}
    </div>
  );
}

// Which card is on, and where it goes. `spot` is a recommendation, or { why } when the
// container asked about won't take it, or null while it is being asked.
function useSpot(card, review, showToast) {
  const { t } = useT();
  const [state, setState] = useState({ card: null, spot: null, place: null });
  const id = card?.entry.entry_id;
  const ask = useCallback(async (place) => {
    setState({ card: id, spot: null, place });
    try {
      const { data } = await sendJson(`/api/locations/${place}/recommend`, 'POST', { entry_id: id });
      const spot = data.rejected ? { why: 'loc.rejectedRule' } : data.full ? { why: 'loc.containerFull' } : data;
      // Full, it may go on into another container; that one is where it is then.
      setState(prev => (prev.card === id && prev.place === place ? { card: id, spot, place: spot.location_id || place } : prev));
    } catch (err) {
      showToast(failureText(t, err, 'loc.errFilingMode'), { error: true });
      setState(prev => (prev.card === id ? { card: id, spot: { why: 'loc.errFilingMode' }, place } : prev));
    }
  }, [id, showToast, t]);
  const planned = card?.recommended;
  useEffect(() => {
    if (!id) return;
    // Asked again now it is its turn: a skipped card, or one put elsewhere, moved the rest.
    if (planned && !review) ask(planned.location_id);
    else setState({ card: id, spot: planned || null, place: planned?.location_id || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new card, not a new object for it
  }, [id, review]);
  return [state.card === id ? state : { spot: null, place: planned?.location_id || null, card: id }, ask];
}

// A pile of cards put away one after another: the card, and the place for it, with what is
// next to it there. `walk` is useFiling's. In a review the cards have their places already
// and the real ones follow.
export default function PutAway({ walk, locations, onStop, onAll, showToast }) {
  const { t } = useT();
  const { cards, into, review } = walk;
  const [at, setAt] = useState(0);
  const [filed, setFiled] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const card = cards[at];
  const [{ spot, place: placeId }, ask] = useSpot(card, review, showToast);
  const place = locations.find(l => l.id === placeId);
  const known = !!spot && !spot.why;
  // Read again after each card: a full page may have made another.
  const pages = useApi(placeId ? `/api/locations/${placeId}/compartments` : null, null, { deps: [at] }).data;
  const page = known && Array.isArray(pages) ? pages.find(p => p.id === spot.compartment_id) : null;
  const pick = choosing || !placeId;

  const next = (put) => {
    const done = filed + (put ? 1 : 0);
    setFiled(done);
    setChoosing(false);
    if (at + 1 < cards.length) { setAt(at + 1); return; }
    showToast(review ? t('putAway.inOrder') : t('putAway.done', { count: done }));
    onStop();
  };
  const putIn = async () => {
    if (review) { next(true); return; }
    setBusy(true);
    try {
      const data = await fileAsShown(card.entry.entry_id, spot, place);
      if (data.container_full) { showToast(t('apiError.compartmentFull')); ask(placeId); } else next(true);
    } catch (err) { showToast(failureText(t, err, 'loc.errFileCard'), { error: true }); }
    setBusy(false);
  };

  const { entry } = card;
  const offered = card.choices?.length ? card.choices : locations.filter(l => !l.locked && takesGame(l, entry.game || LEGACY_GAME)).map(l => l.id);
  const others = offered.filter(id => id !== placeId || spot?.why).map(id => locations.find(l => l.id === id)).filter(Boolean);
  const binder = place && isBinderType(place.type);
  const slot = known && Math.floor(spot.position / 1000);
  const ahead = cards.slice(at + 1, at + 1 + AHEAD);
  const rest = cards.slice(at).filter(c => c.recommended);
  const neighbor = (one) => <b>{displayName(one)}</b>;

  return (
    <div className="put-away">
      <div className="cards-head">
        <div className="cards-title"><h2>{t(review ? 'putAway.orderTitle' : 'putAway.title')}</h2>{into && <p>{locations.find(l => l.id === into)?.name}</p>}</div>
        <div className="cards-tools">
          {!review && !into && rest.length > 1 && <button type="button" className="finder-link" onClick={() => onAll(rest.map(c => c.entry), rest.length)}>{t('putAway.all', { count: rest.length })}</button>}
          <button type="button" className="finder-link" onClick={onStop}>{t('putAway.stop')}</button>
        </div>
      </div>
      <div className="put-progress">
        <b>{t('putAway.of', { n: at + 1, total: cards.length })}</b>
        <span className="home-bar" role="img" aria-label={t('putAway.of', { n: at + 1, total: cards.length })}><i style={{ width: `${(at + 1) / cards.length * 100}%` }} /></span>
        <span>{t('putAway.left', { count: cards.length - at - 1 })}</span>
      </div>
      {review && <p className="home-note">{t('putAway.reviewHint')}</p>}

      <div className="put-columns">
        <div className="put-card"><CardImage key={entry.entry_id} card={entry} alt={displayName(entry)} /><p><b>{displayName(entry)}</b>{cardLine(t, entry)}</p></div>
        <div>
          <section className="glass-panel put-spot" aria-live="polite">
            <div>
              <p className="put-line">{displayName(entry)}, {cardLine(t, entry)}</p>
              {pick ? (
                <>
                  <h3>{t('putAway.where')}</h3>
                  {others.length > 0 ? (
                    <ul className="put-places">
                      {others.map(l => (
                        <li key={l.id}><button type="button" className="finder-chip" onClick={() => { setChoosing(false); ask(l.id); }}><PlaceIcon type={l.type} size={18} /> {l.name}<small>{t('page.fill', { count: l.total_cards || 0, capacity: l.total_capacity || 0 })}</small></button></li>
                      ))}
                    </ul>
                  ) : <p>{t('putAway.nowhere')}</p>}
                </>
              ) : (
                <>
                  <b>{place?.name || spot?.location_name}</b>
                  {known && <h3>{page?.display_label}<br />{t('loc.slotNumber', { n: slot })}</h3>}
                  {!spot && <div className="spinner" />}
                  {spot?.why && <p role="alert">{t(spot.why)}</p>}
                  {known && <p>{spot.after && <>{t('putAway.after')} {neighbor(spot.after)}</>}{spot.after && spot.before && ', '}{spot.before && <>{t(spot.after ? 'putAway.beforeToo' : 'putAway.before')} {neighbor(spot.before)}</>}
                    {!spot.after && !spot.before && t(spot.next_open === 'pocket' ? 'loc.nextEmptyPocket' : spot.next_open === 'end' ? 'loc.endOfRow' : 'loc.firstInSection')}</p>}
                </>
              )}
              <div className="put-buttons">
                {!pick && <button type="button" className="btn btn-primary" disabled={!known || busy} onClick={putIn}><Check size={18} aria-hidden="true" /> {t('putAway.itsIn')}</button>}
                {!review && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => next(false)}>{t('loc.skip')}</button>}
              </div>
              {!review && placeId && (
                <button type="button" className="finder-link put-else" onClick={() => setChoosing(c => !c)}><MapPin size={16} aria-hidden="true" /> {t(choosing ? 'putAway.back' : 'putAway.elsewhere')}</button>
              )}
            </div>
            {!pick && page && place && (binder ? <MiniPage place={place} page={page} spot={spot} entryId={entry.entry_id} /> : <Between spot={spot} />)}
          </section>
          {ahead.length > 0 && (
            <div className="put-next">
              <h4>{t('putAway.next')}</h4>
              <div>{ahead.map(c => <CardImage key={c.entry.entry_id} card={c.entry} alt={displayName(c.entry)} />)}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
