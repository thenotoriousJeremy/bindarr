import { useState } from 'react';
import DeckDialog from './DeckDialog';
import { failureText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { fetchJson, sendJson } from '../../utils/request';

// The import dialog: a pasted decklist, compared against the collection, then the
// owned cards added to the open deck: to what is already there, unless the list's
// counts are to replace it. The server reads the list and matches the names
// (utils/deckImport.js). The text and comparison live in DeckBuilder, so closing
// the dialog keeps what was pasted. A Sideboard section's cards go to the
// sideboard, a Commander section's lead the deck (where its format has a command
// zone), and a Maybeboard's stay out (shared/decklist.mjs).
export default function DeckImportDialog({
  activeDeck, deckRules, importText, setImportText, importComparison, setImportComparison,
  comparingImport, setComparingImport, setShowImportModal, showToast, loadDeckDetails,
}) {
  const { t } = useT();
  const [replace, setReplace] = useState(false);
  // { done, total } while the cards are being added.
  const [progress, setProgress] = useState(null);

  const match = () => fetchJson(`/api/decks/${activeDeck.id}/match`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decklist_text: importText }),
  }).then(({ data }) => data.lines);

  const handleCompareImport = async () => {
    if (!importText.trim() || !activeDeck) return;
    setComparingImport(true);
    try {
      setImportComparison(await match());
    } catch (err) {
      showToast(failureText(t, err, 'deck.errSearch'), { error: true });
    } finally {
      setComparingImport(false);
    }
  };

  // The count a line leaves its card at, and whether there is anything to do for it.
  const countOf = (line) => (replace ? line.set : line.added);
  const leads = (line) => line.commander && line.board === 'main' && !!deckRules?.commander;
  const toDo = (line) => !!line.card_id && countOf(line) > 0 && (countOf(line) !== line.in_deck || leads(line));

  const handleImportDeck = async () => {
    if (!activeDeck || progress) return;
    setProgress({ done: 0, total: 0 });
    const cards = `/api/decks/${activeDeck.id}/cards`;
    let changed = 0;
    let added = 0;
    const refused = [];
    try {
      // Read again, so that the counts sent are not older than the deck.
      const lines = (await match()).filter(toDo).sort((a, b) => (countOf(a) - a.in_deck) - (countOf(b) - b.in_deck));
      for (const [i, line] of lines.entries()) {
        setProgress({ done: i, total: lines.length });
        const count = countOf(line);
        try {
          if (count !== line.in_deck) {
            await sendJson(cards, 'POST', { card_id: line.card_id, quantity: count, board: line.board });
            changed++;
            added += Math.max(0, count - line.in_deck);
          }
          if (leads(line)) {
            await sendJson(`${cards}/${encodeURIComponent(line.card_id)}/commander`, 'PUT', { commander: true }).catch(() => {});
          }
        } catch (err) {
          console.error(err);
          refused.push(line.card_name);
        }
      }
    } catch (err) {
      showToast(failureText(t, err, 'deck.errSearch'), { error: true });
      setProgress(null);
      return;
    }
    setProgress(null);

    if (refused.length) showToast(t('deck.importRefused', { names: refused.join(', ') }), { error: true });
    if (changed === 0) {
      if (!refused.length) showToast(t('deck.errNoMatches'), { error: true });
      return;
    }
    if (!refused.length) showToast(added > 0 ? t('deck.imported', { count: added }) : t('common.saved'));
    await loadDeckDetails(activeDeck.id);
    setImportText('');
    setImportComparison(null);
    setShowImportModal(false);
  };

  const close = () => { if (progress) return; setShowImportModal(false); setImportComparison(null); };
  const complete = (line) => !!line.card_id && countOf(line) === (replace ? line.requested : line.in_deck + line.requested);

  return (
    <DeckDialog title={t('deck.pasteList')} onClose={close} dirty={!!importText.trim()}
      foot={(
        <>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={!!progress}>{t('common.cancel')}</button>
          {!importComparison
            ? <button type="button" className="btn btn-primary" onClick={handleCompareImport} disabled={!importText.trim() || comparingImport}>{t('deck.compare')}</button>
            : <button type="button" className="btn btn-primary" onClick={handleImportDeck} disabled={!!progress || !importComparison.some(toDo)}>{t('pick.deck')}</button>}
        </>
      )}>
      <p className="home-note">{t('deck.pasteDecklistHint')}</p>
      <textarea
        className="input-control deck-text"
        rows={8}
        placeholder={t('deck.importPlaceholder')}
        aria-label={t('deck.pasteList')}
        value={importText}
        disabled={!!progress}
        onChange={e => { setImportText(e.target.value); setImportComparison(null); }}
      />
      {deckRules.sideboard && <p className="home-note">{t('deck.importSectionsHint')}</p>}

      {progress ? (
        <p className="home-note" role="status">{t('deck.importProgress', progress)}</p>
      ) : comparingImport ? (
        <p className="home-note" role="status">{t('deck.comparing')}</p>
      ) : importComparison && (
        <div className="deck-preview">
          <h3>{t('deck.fullyOwnedSpecies', { owned: importComparison.filter(complete).length, total: importComparison.length })}</h3>
          {importComparison.some(line => line.in_deck > 0) && (
            <label className="home-note">
              <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} /> {t('deck.importReplace')}
            </label>
          )}
          <ul>
            {importComparison.map((line, idx) => (
              <li key={idx}>
                <span>
                  <b>{line.name}</b>
                  <small>{[
                    t('deck.reqQuantity', { count: line.requested }),
                    line.board === 'side' && t('deck.sideboard'),
                    line.in_deck > 0 && t('deck.importInDeck', { count: line.in_deck }),
                    line.card_id && line.owned < line.requested && t('deck.importPartial', { owned: line.owned, requested: line.requested }),
                  ].filter(Boolean).join(' · ')}</small>
                </span>
                <b className={complete(line) ? undefined : 'deck-need'}>
                  {!line.card_id
                    ? t('deck.importMissing')
                    : countOf(line) < line.in_deck
                      ? `×${line.in_deck} → ×${countOf(line)}`
                      : `+${countOf(line) - line.in_deck}`}
                </b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </DeckDialog>
  );
}
