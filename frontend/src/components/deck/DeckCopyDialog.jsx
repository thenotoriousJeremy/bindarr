import DeckDialog from './DeckDialog';
import { buildDeckExport, buylistNeeds } from '../../utils/deckText';
import { isSideboard } from '../../utils/deckRules';
import { buildMassEntry, massEntryPage } from '../../utils/tcgMassEntryUrl';
import { saveFile, safeFileName } from '../../utils/saveFile';
import { gameInfo } from '../../utils/games';
import { useT } from '../../utils/i18n';
import { copyText } from '../../utils/clipboard';

// "Copy as text": the deck as the game's own app reads it, plain, or only what is
// missing (which also opens in TCGplayer). The sideboard is written as its own
// section, the way those apps read one back (shared/decklist.mjs writeDecklist).
// The chosen format is DeckBuilder's, so it is kept between openings.
export default function DeckCopyDialog({ deck, rules, format, setFormat, onClose, showToast }) {
  const { t } = useT();
  const game = deck.game || 'pokemon';
  const own = { mtg: ['mtga', 'deck.formatMtga'], pokemon: ['ptcgl', 'deck.chipTcgl'] }[game];
  const formats = [...(own ? [own] : []), ['plain', 'deck.chipPlain'], ['buylist', 'deck.chipMissing']];
  const chosen = formats.some(([key]) => key === format) ? format : formats[0][0];
  const sold = !!gameInfo(game)?.marketplaces?.tcgplayer;
  // A Commander section only for a format with a command zone: a deck moved to
  // another format keeps the crowns it had.
  const text = buildDeckExport(deck.cards, chosen, { commanders: !!rules.commander });

  const copy = async () => {
    if (await copyText(text)) showToast(t('deck.copied')); else showToast(t('lists.errCopy'), { error: true });
  };

  const save = () => saveFile(new Blob([text], { type: 'text/plain' }), safeFileName(`${deck.name}.txt`))
    .catch((err) => { console.error(err); showToast(t('common.errSave'), { error: true }); });

  // TCGplayer Mass Entry with the list already filled in (its `c` link parameter).
  // Still copied, for a list too long to fit in a link.
  const openMassEntry = async () => {
    if (!text) { showToast(t('lists.missingNone')); return; }
    // Per card, both boards' copies against the copies owned.
    const { url } = buildMassEntry(buylistNeeds(deck.cards), { game });
    const copying = copyText(text); // before the page takes the focus
    window.open(url || massEntryPage(game), '_blank', 'noopener');
    if (url) showToast(t('deck.buylistOpened'));
    else if (await copying) showToast(t('deck.buylistCopied'));
    else showToast(t('massEntry.copyFailed'), { error: true });
  };

  return (
    <DeckDialog title={t('cards.export')} onClose={onClose}
      foot={(
        <>
          {sold && chosen === 'buylist' && <button type="button" className="btn btn-secondary" onClick={openMassEntry}>{t('deck.copyOpenTcg')}</button>}
          <button type="button" className="btn btn-secondary" onClick={save}>{t('deck.saveFile')}</button>
          <button type="button" className="btn btn-primary" onClick={copy}>{t('common.copy')}</button>
        </>
      )}>
      <div className="deck-choices" role="group" aria-label={t('cards.export')}>
        {formats.map(([key, label]) => (
          <button key={key} type="button" className="finder-chip" aria-pressed={chosen === key} onClick={() => setFormat(key)}>{t(label)}</button>
        ))}
      </div>
      {sold && chosen === 'buylist' && <p className="home-note">{t('deck.buylistHint')}</p>}
      {chosen !== 'buylist' && deck.cards.some(isSideboard) && <p className="home-note">{t('deck.exportSideboardHint')}</p>}
      <textarea readOnly className="input-control deck-text" rows={12} value={text} aria-label={t('cards.export')} />
    </DeckDialog>
  );
}
