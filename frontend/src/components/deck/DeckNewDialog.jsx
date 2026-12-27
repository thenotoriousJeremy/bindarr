import { useEffect, useState } from 'react';
import { CircleAlert, Upload } from 'lucide-react';
import DeckDialog from './DeckDialog';
import AnyPrintingField from './AnyPrintingField';
import GameChips from '../GameChips';
import { formatNames, defaultTargetSize, rulesFor, supportsAnyPrinting } from '../../utils/deckRules';
import { offersPrecons } from '../../utils/games';
import { useT } from '../../utils/i18n';
import { failureText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';
import { useMoney } from './deckActions';

const DEMO = !!import.meta.env?.VITE_DEMO;
const TYPING_MS = 500;

// What a pasted list would be: how much of it is owned and what the rest costs
// (POST /api/decks/preview), a moment after the typing stops.
function useListPreview(text, format, game, anyPrinting) {
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!text.trim()) { setPreview(null); return undefined; }
    let current = true;
    const timer = setTimeout(() => {
      sendJson('/api/decks/preview', 'POST', { decklist_text: text, decklist_format: format, game, any_printing: anyPrinting })
        .then(({ data }) => { if (current) setPreview(data); })
        .catch((err) => { console.error(err); if (current) setPreview({ failed: true, lines: [], unmatched: [] }); });
    }, TYPING_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [text, format, game, anyPrinting]);
  return preview;
}

function Preview({ preview, target, want, setWant }) {
  const { t } = useT();
  const money = useMoney();
  if (!preview) return <p className="home-note">{t('deck.pasteHint')}</p>;
  if (preview.failed) return <p className="home-note">{t('importer.errRead')}</p>;
  const lines = preview.lines.filter(l => !l.outside);
  const total = lines.reduce((n, l) => n + l.quantity, 0);
  const have = lines.reduce((n, l) => n + l.have, 0);
  const inMain = lines.filter(l => l.board !== 'side').reduce((n, l) => n + l.quantity, 0);
  const missing = total - have;
  const price = money(preview.missing_value);
  return (
    <>
      <h3>{t('deck.youHave', { have, total })}</h3>
      <p>
        {[
          missing > 0 && (price ? t('deck.missingAbout', { count: missing, price }) : t('deck.need', { count: missing })),
          inMain < target && t('deck.moreToReach', { count: target - inMain, target }),
        ].filter(Boolean).join(' · ')}
      </p>
      <ul>
        {lines.filter(l => l.have < l.quantity).map(l => (
          <li key={`${l.board} ${l.card_id}`}>
            <CircleAlert size={18} aria-hidden="true" />
            <span><b>{l.name}</b><small>{t('deck.lineHave', { where: `${l.set_name || ''} ${l.number || ''}`.trim(), have: l.have, total: l.quantity })}</small></span>
            <b>{t('deck.need', { count: l.quantity - l.have })}</b>
          </li>
        ))}
      </ul>
      {preview.unmatched.length > 0 && <p className="deck-need">{t('deck.unmatched', { names: preview.unmatched.map(u => u.name).join(', ') })}</p>}
      {missing > 0 && (
        <label className="deck-check">
          <input type="checkbox" checked={want} onChange={(e) => setWant(e.target.checked)} />
          {t('deck.wantMissing')}
        </label>
      )}
    </>
  );
}

// "New deck", one form. It is DeckBuilder's state (useNewDeckForm), so a half
// filled one is still there after closing.
export default function DeckNewDialog({ form, showToast, onClose, onMade, onReadyMade, onWant }) {
  const { t } = useT();
  const { name, game, pickGame, format, size, anyPrinting, paste, text, listFormat, want, set } = form;
  const [busy, setBusy] = useState(false);
  const preview = useListPreview(paste ? text : '', listFormat, game, anyPrinting);
  const target = parseInt(size, 10) || defaultTargetSize(game, format);

  const make = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const { data } = await sendJson('/api/decks', 'POST', {
        name, game, format, category: '', target_size: target, any_printing: anyPrinting,
        decklist_text: paste ? text : '', decklist_format: listFormat,
      });
      showToast(t('deck.created'));
      if (paste && want && preview?.lines.some(l => !l.outside && l.have < l.quantity)) await onWant(data.id);
      form.reset();
      onMade(data.id);
    } catch (err) {
      showToast(failureText(t, err, 'deck.errCreate'), { error: true });
      setBusy(false);
    }
  };

  const readFile = (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      set.text(String(reader.result || ''));
      set.listFormat('manabox');
      if (!name.trim()) set.name(file.name.replace(/\.txt$/i, ''));
    };
    reader.onerror = () => showToast(t('settings.errReadFile'), { error: true });
    reader.readAsText(file);
    event.target.value = '';
  };

  const from = (on, label, onClick) => <button type="button" className="finder-chip" aria-pressed={on} onClick={onClick}>{label}</button>;

  return (
    <DeckDialog title={t('deck.newDeck')} onClose={onClose} wide={paste}
      foot={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" form="deck-new" className="btn btn-primary" disabled={!name.trim() || busy}>{t('deck.makeDeck')}</button>
        </>
      )}>
      <form id="deck-new" onSubmit={make} className="deck-new">
        {pickGame && <GameChips feature="decks" value={game} onChange={pickGame} />}
        <div className="deck-fields">
          <label className="form-group">
            {t('common.name')}
            <input className="input-control" value={name} onChange={(e) => set.name(e.target.value)} required data-autofocus />
          </label>
          <label className="form-group">
            {t('deck.rules')}
            <select className="input-control" value={format} onChange={(e) => { set.format(e.target.value); set.size(defaultTargetSize(game, e.target.value)); }}>
              {formatNames(game).map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
          <label className="form-group">
            {t('deck.cardsNumber')}
            <input type="number" min="1" max="300" className="input-control" value={size} onChange={(e) => set.size(e.target.value)} />
          </label>
        </div>
        {supportsAnyPrinting(game) && <AnyPrintingField t={t} checked={anyPrinting} onChange={set.anyPrinting} />}
        <div className="deck-choices">
          <b id="deck-from">{t('deck.startFrom')}</b>
          <div role="group" aria-labelledby="deck-from">
            {from(!paste, t('deck.startNothing'), () => set.paste(false))}
            {from(paste, t('deck.pasteList'), () => set.paste(true))}
            {offersPrecons(game) && !DEMO && from(false, t('addMenu.precon'), onReadyMade)}
          </div>
        </div>
        {paste && (
          <div className="deck-paste">
            <div>
              {/* ManaBox is an app for Magic alone. */}
              {game === 'mtg' && (
                <div className="deck-choices">
                  <select className="select-control" value={listFormat} onChange={(e) => set.listFormat(e.target.value)} aria-label={t('deck.listKind')}>
                    <option value="plain">{t('deck.importFormatPlain')}</option>
                    <option value="manabox">{t('deck.importFormatManaBox')}</option>
                  </select>
                  {listFormat === 'manabox' && (
                    <label className="btn btn-secondary">
                      <Upload size={14} aria-hidden="true" /> {t('deck.chooseManaBoxFile')}
                      <input type="file" accept=".txt,text/plain" onChange={readFile} className="visually-hidden" />
                    </label>
                  )}
                </div>
              )}
              <textarea className="input-control deck-text" rows={12} value={text} onChange={(e) => set.text(e.target.value)} placeholder={t('deck.importPlaceholder')} aria-label={t('deck.pasteList')} />
              {rulesFor(game, format).sideboard && <p className="home-note">{t('deck.importSectionsHint')}</p>}
            </div>
            <div className="deck-preview" aria-live="polite">
              <Preview preview={preview} target={target} want={want} setWant={set.want} />
            </div>
          </div>
        )}
      </form>
    </DeckDialog>
  );
}
