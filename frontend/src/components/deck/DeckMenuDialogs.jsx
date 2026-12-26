import { useState } from 'react';
import DeckDialog from './DeckDialog';
import CardImage from '../CardImage';
import { useT } from '../../utils/i18n';
import { displayName } from '../../utils/languages';
import { takesGame } from '../../utils/games';
import { useApi } from '../../utils/useApi';
import { failureText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';
import { historyUndo, undoToast } from '../../utils/undo';
import { DECK_CATEGORIES, deckCategoryLabel } from './deckHelpers';

// The card the overview shows the deck by; '' lets it pick one itself.
export function CoverDialog({ deck, onPick, onClose }) {
  const { t } = useT();
  const cards = [...new Map(deck.cards.map(c => [c.id, c])).values()];
  return (
    <DeckDialog title={t('deck.menuCover')} onClose={onClose}
      foot={<button type="button" className="btn btn-secondary" onClick={() => onPick('')}>{t('deck.coverAuto')}</button>}>
      {!cards.length ? <p className="home-note">{t('deck.errEmptyDeck')}</p> : (
        <ul className="deck-pictures">
          {cards.map(card => (
            <li key={card.id}>
              <button type="button" aria-pressed={deck.cover_card_id === card.id} onClick={() => onPick(card.id)} aria-label={displayName(card)} title={displayName(card)}>
                <CardImage card={card} alt="" loading="lazy" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </DeckDialog>
  );
}

// A word of the user's own for the deck, the old categories offered as they are
// typed. Those are kept in English and shown translated.
export function LabelDialog({ deck, onSave, onClose }) {
  const { t } = useT();
  const shown = deck.category ? deckCategoryLabel(t, deck.category) : '';
  const [label, setLabel] = useState(shown);
  const save = (e) => {
    e.preventDefault();
    const typed = label.trim();
    onSave(DECK_CATEGORIES.find(c => deckCategoryLabel(t, c) === typed) || typed);
  };
  return (
    <DeckDialog title={t('deck.menuLabel')} onClose={onClose} dirty={label !== shown}
      foot={<button type="submit" form="deck-label" className="btn btn-primary">{t('common.save')}</button>}>
      <form id="deck-label" onSubmit={save}>
        <label className="form-group">
          {t('deck.menuLabel')}
          <input className="input-control" list="deck-labels" maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <datalist id="deck-labels">{DECK_CATEGORIES.map(c => <option key={c} value={deckCategoryLabel(t, c)} />)}</datalist>
      </form>
    </DeckDialog>
  );
}

// A deck bought whole: its cards as copies, optionally straight into a container.
export function CollectDialog({ deck, showToast, onDone, onClose }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [locationId, setLocationId] = useState('');
  const { data } = useApi('/api/locations');
  const locations = Array.isArray(data) ? data : [];
  const collect = async () => {
    setBusy(true);
    try {
      const { data: answer } = await sendJson(`/api/decks/${deck.id}/add-to-collection`, 'POST', { location_id: locationId ? parseInt(locationId, 10) : null });
      showToast(t('lists.collected', { count: answer.copies }), undoToast(historyUndo(answer), { showToast, t, onDone }));
      onDone();
    } catch (err) {
      showToast(failureText(t, err, 'lists.errCollect'), { error: true });
      setBusy(false);
    }
  };
  return (
    <DeckDialog title={t('lists.collectTitle', { name: deck.name })} onClose={onClose}
      foot={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={collect} disabled={busy}>{t('addMenu.title')}</button>
        </>
      )}>
      <p className="home-note">{t('lists.collectBody')}</p>
      <label className="form-group">
        {t('nav.storage')}
        <select className="select-control" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          <option value="">{t('cards.unsorted')}</option>
          {locations.filter(l => takesGame(l, deck.game)).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
    </DeckDialog>
  );
}
