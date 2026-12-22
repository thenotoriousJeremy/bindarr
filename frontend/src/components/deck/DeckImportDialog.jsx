import { X } from 'lucide-react';
import Modal from '../Modal';
import { parseDeckList, pickDeckLineCard } from '../../utils/deckText';
import { useT } from '../../utils/i18n';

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
  const search = (name) => fetch(`/api/search?name=${encodeURIComponent(name)}&scope=collection&game=${game}`);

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
        const res = await search(rawName);
        if (res.ok) {
          const cards = await res.json();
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
        }
      } catch (err) {
        console.error(err);
      }
    }
    setImportComparison(results);
    setComparingImport(false);
  };

  // Add one card to its board, and mark it as a commander where the list says it
  // leads the deck and the format has a command zone. True when the add was taken.
  const addLine = async (cardId, quantity, board, commander) => {
    const added = await fetch(`/api/decks/${activeDeck.id}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ card_id: cardId, quantity, board })
    });
    if (added.ok && commander && board === 'main' && deckRules?.commander) {
      await fetch(`/api/decks/${activeDeck.id}/cards/${encodeURIComponent(cardId)}/commander`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commander: true })
      }).catch(() => {});
    }
    return added.ok;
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
          if (await addLine(item.card.id, addQty, item.board || 'main', item.commander)) addedCount++;
        } catch (err) {
          console.error(err);
        }
      }
    } else {
      for (const parsed of deckLines(importText)) {
        try {
          const res = await search(parsed.name);
          if (res.ok) {
            const cards = await res.json();
            if (cards.length > 0 && await addLine(pickDeckLineCard(cards, parsed, game).id, parsed.qty, parsed.board, parsed.commander)) {
              addedCount++;
            }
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
      showToast(t('deck.errNoMatches'));
    }
  };

  return (
    <Modal onClose={() => { setShowImportModal(false); setImportComparison(null); }} label={t('deck.importTitle')} dirty={!!importText.trim()} closeOnBackdrop={false}
      className="glass-panel deck-dialog" style={{ maxWidth: '600px', width: '100%', padding: '1.75rem', position: 'relative', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
        <button className="btn btn-secondary btn-icon-only" onClick={() => { setShowImportModal(false); setImportComparison(null); }} aria-label={t('common.close')} style={{ position: 'absolute', top: '1rem', right: '1rem', borderRadius: '50%' }}>
          <X size={16} />
        </button>
        <h3 style={{ fontSize: '1.2rem', color: 'var(--text-strong)', marginBottom: '0.5rem' }}>{t('deck.importTitle')}</h3>
        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>{t('deck.pasteDecklistHint')}</p>
        
        <textarea
          className="input-control"
          style={{ width: '100%', minHeight: '120px', maxHeight: '180px', fontFamily: 'monospace', fontSize: '0.8rem', resize: 'vertical' }}
          placeholder={t('deck.importPlaceholder')}
          value={importText}
          onChange={e => { setImportText(e.target.value); setImportComparison(null); }}
        />
        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0.4rem 0 0' }}>{t('deck.importSectionsHint')}</p>

        {/* Comparison results table */}
        {comparingImport ? (
          <div style={{ padding: '1.5rem', textAlign: 'center' }}>
            <div className="spinner" style={{ margin: '0 auto 0.5rem auto' }}></div>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('deck.comparing')}</span>
          </div>
        ) : importComparison && (
          <div style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', flex: 1, overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              <span>{t('deck.availabilityBreakdown')}</span>
              <span style={{ color: 'var(--accent-yellow)', fontWeight: 700 }}>
                {t('deck.fullyOwnedSpecies', { owned: importComparison.filter(i => i.status === 'full').length, total: importComparison.length })}
              </span>
            </div>
            <div style={{ background: 'rgba(0,0,0,0.2)', border: '1px solid var(--border-glass)', borderRadius: 'var(--radius-sm)', padding: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.4rem', maxHeight: '180px', overflowY: 'auto' }}>
              {importComparison.map((item, idx) => (
                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', padding: '0.25rem 0.5rem', background: 'rgba(255,255,255,0.02)', borderRadius: '4px' }}>
                  <span style={{ color: 'var(--text-strong)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                    {item.rawName}
                    {item.board === 'side' && (
                      <span style={{ fontSize: '0.75rem', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border-glass)' }}>
                        {t('deck.sideboard')}
                      </span>
                    )}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: 'var(--text-secondary)' }}>{t('deck.reqQuantity', { count: item.requestedQty })}</span>
                    <span style={{
                      padding: '2px 6px',
                      borderRadius: '10px',
                      fontWeight: 700,
                      fontSize: '0.75rem',
                      background: item.status === 'full' ? 'rgba(74, 222, 128, 0.15)' : item.status === 'partial' ? 'rgba(234, 179, 8, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                      color: item.status === 'full' ? 'var(--type-grass)' : item.status === 'partial' ? 'var(--accent-yellow)' : 'var(--accent-red)',
                      border: item.status === 'full' ? '1px solid rgba(74, 222, 128, 0.3)' : item.status === 'partial' ? '1px solid rgba(234, 179, 8, 0.3)' : '1px solid rgba(239, 68, 68, 0.3)'
                    }}>
                      {item.status === 'full'
                        ? t('deck.importOwned', { count: item.ownedQty })
                        : item.status === 'partial'
                          ? t('deck.importPartial', { owned: item.ownedQty, requested: item.requestedQty })
                          : t('deck.importMissing')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => { setShowImportModal(false); setImportComparison(null); }}>{t('common.cancel')}</button>
          {!importComparison ? (
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={handleCompareImport} disabled={!importText.trim()}>{t('deck.compare')}</button>
          ) : (
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={handleImportDeck}>{t('deck.importMatched')}</button>
          )}
        </div>
    </Modal>
  );
}
