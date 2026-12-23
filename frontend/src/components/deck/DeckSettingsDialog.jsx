import { useState } from 'react';
import DeckDialog from './DeckDialog';
import AnyPrintingField from './AnyPrintingField';
import { formatNames, supportsAnyPrinting } from '../../utils/deckRules';
import { useT } from '../../utils/i18n';
import { newDeckDefaults } from './deckHelpers';

// "Name, rules and size". `onSave` takes the properties PUT /decks/:id takes.
export default function DeckSettingsDialog({ deck, game, onSave, onClose }) {
  const { t } = useT();
  const [first] = useState(() => ({
    name: deck.name,
    description: deck.description || '',
    format: deck.format || newDeckDefaults(game).format,
    target_size: deck.target_size || newDeckDefaults(game).targetSize,
    any_printing: !!deck.any_printing,
  }));
  const [draft, setDraft] = useState(first);
  const set = (key) => (value) => setDraft(d => ({ ...d, [key]: value }));

  return (
    <DeckDialog
      title={t('deck.menuRules')} onClose={onClose} dirty={Object.keys(first).some(k => String(first[k]) !== String(draft[k]))}
      foot={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={!draft.name.trim()} onClick={() => onSave({ ...draft, target_size: parseInt(draft.target_size, 10) || 60 })}>{t('deck.saveProperties')}</button>
        </>
      )}
    >
      <div className="deck-fields">
        <label className="form-group">
          {t('deck.deckName')}
          <input className="input-control" value={draft.name} onChange={(e) => set('name')(e.target.value)} />
        </label>
        <label className="form-group">
          {t('deck.rules')}
          <select className="input-control" value={draft.format} onChange={(e) => set('format')(e.target.value)}>
            {/* A format saved before the lists existed stays selectable. */}
            {[...new Set([...formatNames(game), draft.format].filter(Boolean))].map(f => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        <label className="form-group">
          {t('deck.cardsNumber')}
          <input type="number" min="1" max="300" className="input-control" value={draft.target_size} onChange={(e) => set('target_size')(e.target.value)} />
        </label>
      </div>
      {supportsAnyPrinting(game) && <AnyPrintingField t={t} checked={draft.any_printing} onChange={set('any_printing')} />}
      <label className="form-group">
        {t('deck.descriptionOptional')}
        <textarea className="input-control" rows={3} value={draft.description} onChange={(e) => set('description')(e.target.value)} />
      </label>
    </DeckDialog>
  );
}
