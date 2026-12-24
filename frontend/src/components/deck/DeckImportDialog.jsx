import DeckDialog from './DeckDialog';
import { parseDeckList, pickDeckLineCard } from '../../utils/deckText';
import { useT } from '../../utils/i18n';
import { fetchJson, sendJson } from '../../utils/request';

// The import dialog: a pasted decklist, compared against the collection, then the
// owned cards added to the open deck. The text and comparison live in DeckBuilder,
// so closing the dialog keeps what was pasted. A Sideboard section's cards go to
// the sideboard, a Commander section's lead the deck (where its format has a
// command zone), and a Maybeboard's stay out (utils/deckText parseDeckList).
export default function DeckImportDialog({
  activeDeck, deckRules, importText, setImportText, importComparison, setImportComparison,
  comparingImport, setComparingImport, setShowImportModal, showToast, loadDeckDetails,
}) {
  const { t } = useT();
  const game = activeDeck?.game || 'pokemon';
  // The cards of the pasted list a deck takes: a Maybeboard card is in no board.
  const deckLines = (text) => parseDeckList(text).filter(line => line.board && line.qty >= 1);
  const search = (name) => fetchJson(`/api/search?name=${encodeURIComponent(name)}&scope=collection&game=${game}`)
    .then(({ data }) => data);

  const handleCompareImport = async () => {
    if (!importText.trim() || !activeDeck) return;
    setComparingImport(true);
    const results = [];
    // The copies owned go to a card's lines in both boards together, so each line
    // is compared with what the lines before it left.
    const promised = new Map();

    for (const parsed of deckLines(importText)) {
      const { qty, name: rawName, board, commander } = parsed;

      try {
        const cards = await search(rawName);
        if (cards.length > 0) {
          const card = pickDeckLineCard(cards, parsed, game);
          const owned = Math.max(0, (card.owned_qty || 0) - (promised.get(card.id) || 0));
          promised.set(card.id, (promised.get(card.id) || 0) + Math.min(qty, owned));
          const inDeck = activeDeck.cards.find(c => c.id === card.id && (c.board || 'main') === board)?.quantity || 0;
          results.push({
            rawName,
            requestedQty: qty,
            ownedQty: owned,
            inDeckQty: inDeck,
            card: card,
            board,
            commander,
            status: owned >= qty ? 'full' : owned > 0 ? 'partial' : 'missing'
          });
        } else {
          results.push({
            rawName,
            requestedQty: qty,
            ownedQty: 0,
            inDeckQty: 0,
            card: null,
            board,
            commander,
            status: 'missing'
          });
        }
      } catch (err) {
        console.error(err);
      }
    }
    setImportComparison(results);
    setComparingImport(false);
  };

  // Add one card to its board, and mark it as a commander where the list says it
  // leads the deck and the format has a command zone. Throws when the add is refused.
  const addLine = async (cardId, quantity, board, commander) => {
    const cards = `/api/decks/${activeDeck.id}/cards`;
    await sendJson(cards, 'POST', { card_id: cardId, quantity, board });
    if (commander && board === 'main' && deckRules?.commander) {
      await sendJson(`${cards}/${encodeURIComponent(cardId)}/commander`, 'PUT', { commander: true }).catch(() => {});
    }
  };

  const handleImportDeck = async () => {
    if (!activeDeck) return;
    const itemsToImport = importComparison
      ? importComparison.filter(item => item.card && item.ownedQty > 0)
      : [];

    if (itemsToImport.length === 0 && !importText.trim()) return;

    // Counts only the adds the server took: a card the deck's rules refuse (a
    // copy limit, another game) answers 400, and is not "imported".
    let addedCount = 0;

    if (importComparison) {
      for (const item of itemsToImport) {
        try {
          const addQty = Math.min(item.requestedQty, item.ownedQty);
          await addLine(item.card.id, addQty, item.board || 'main', item.commander);
          addedCount += addQty;
        } catch (err) {
          console.error(err);
        }
      }
    } else {
      for (const parsed of deckLines(importText)) {
        try {
          const cards = await search(parsed.name);
          if (cards.length > 0) {
            await addLine(pickDeckLineCard(cards, parsed, game).id, parsed.qty, parsed.board, parsed.commander);
            addedCount += parsed.qty;
          }
        } catch (err) {
          console.error(err);
        }
      }
    }

    if (addedCount > 0) {
      showToast(t('deck.imported', { count: addedCount }));
      await loadDeckDetails(activeDeck.id);
      setImportText('');
      setImportComparison(null);
      setShowImportModal(false);
    } else {
      showToast(t('deck.errNoMatches'), { error: true });
    }
  };

  const close = () => { setShowImportModal(false); setImportComparison(null); };

  return (
    <DeckDialog title={t('deck.pasteList')} onClose={close} dirty={!!importText.trim()}
      foot={(
        <>
          <button type="button" className="btn btn-secondary" onClick={close}>{t('common.cancel')}</button>
          {!importComparison
            ? <button type="button" className="btn btn-primary" onClick={handleCompareImport} disabled={!importText.trim() || comparingImport}>{t('deck.compare')}</button>
            : <button type="button" className="btn btn-primary" onClick={handleImportDeck}>{t('pick.deck')}</button>}
        </>
      )}>
      <p className="home-note">{t('deck.pasteDecklistHint')}</p>
      <textarea
        className="input-control deck-text"
        rows={8}
        placeholder={t('deck.importPlaceholder')}
        aria-label={t('deck.pasteList')}
        value={importText}
        onChange={e => { setImportText(e.target.value); setImportComparison(null); }}
      />
      <p className="home-note">{t('deck.importSectionsHint')}</p>

      {comparingImport ? (
        <p className="home-note" role="status">{t('deck.comparing')}</p>
      ) : importComparison && (
        <div className="deck-preview">
          <h3>{t('deck.fullyOwnedSpecies', { owned: importComparison.filter(i => i.status === 'full').length, total: importComparison.length })}</h3>
          <ul>
            {importComparison.map((item, idx) => (
              <li key={idx}>
                <span>
                  <b>{item.rawName}</b>
                  <small>{[t('deck.reqQuantity', { count: item.requestedQty }), item.board === 'side' && t('deck.sideboard')].filter(Boolean).join(' · ')}</small>
                </span>
                <b className={item.status === 'full' ? undefined : 'deck-need'}>
                  {item.status === 'full'
                    ? t('panel.have', { count: item.ownedQty })
                    : item.status === 'partial'
                      ? t('deck.importPartial', { owned: item.ownedQty, requested: item.requestedQty })
                      : t('deck.importMissing')}
                </b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </DeckDialog>
  );
}
