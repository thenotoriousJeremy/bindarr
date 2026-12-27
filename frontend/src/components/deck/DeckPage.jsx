import { ChevronLeft, ChevronRight, CircleAlert, Copy, DoorOpen, Ellipsis, Shuffle } from 'lucide-react';
import MenuButton from '../MenuButton';
import DeckFinder from './DeckFinder';
import DeckCards from './DeckCards';
import DeckSide from './DeckSide';
import { useT } from '../../utils/i18n';
import { usePhone } from '../../utils/useMediaQuery';
import { isSideboard, offersSideboard, supportsAnyPrinting } from '../../utils/deckRules';
import { copiesIn, inOwnBox } from '../../utils/deckView';
import { missingCopies } from './deckHelpers';

// The open deck: what it is and what can be done with it, the finder, the cards
// and whether it is ready. State and handlers are DeckBuilder's.
export default function DeckPage({
  deck, place, game, rules, onBack, board, onBoard, view, locations, saving, busy, blocked, inDeck,
  onPut, onQty, onMove, onCommander, onPreview, onWant, onHand, onCopy, onTake, onDialog, onDuplicate, onDelete, onAnyPrinting, showToast,
}) {
  const { t, locale } = useT();
  const phone = usePhone();
  const out = !!deck.checked_out;
  const main = deck.cards.filter(c => !isSideboard(c));
  const total = copiesIn(main, game);
  const sideCount = copiesIn(deck.cards.filter(isSideboard), game);
  const short = deck.cards.reduce((n, c) => n + (missingCopies(c) || 0), 0);
  const takesSide = offersSideboard(rules.sideboard) || sideCount > 0;
  const addTo = offersSideboard(rules.sideboard) && board === 'side' ? 'side' : 'main';
  // A Riftbound list has the legend, runes and battlefields in it, and no hand is drawn from those.
  const drawsHand = game !== 'riftbound';

  const cards = [deck.format, t('cards.nCards', { count: total })].filter(Boolean).join(' · ');
  const about = sideCount > 0 ? t('deck.andSideboard', { cards, count: sideCount }) : cards;
  const takeLabel = t(out ? 'deck.itsBack' : 'deck.takeOut');

  // A menu line with what it is set to now under it or beside it.
  const set = (label, value) => <>{label}{value && <small>{value}</small>}</>;
  const groups = [
    // A phone's header has room for two buttons.
    ...(phone ? [{ items: [
      { key: 'copy', label: t('cards.export'), onSelect: onCopy },
      { key: 'take', label: takeLabel, disabled: busy, onSelect: onTake },
    ] }] : []),
    { items: [
      { key: 'rules', label: set(t('deck.menuRules'), [deck.name, deck.format, deck.target_size].filter(Boolean).join(' · ')), onSelect: () => onDialog('settings') },
      { key: 'cover', label: set(t('deck.menuCover'), deck.cards.find(c => c.id === deck.cover_card_id)?.name), onSelect: () => onDialog('cover') },
      { key: 'label', label: set(t('deck.menuLabel'), deck.category), onSelect: () => onDialog('label') },
      supportsAnyPrinting(game) && { key: 'any', label: set(t('deck.anyPrintingCounts'), t(deck.any_printing ? 'common.on' : 'common.off')), title: t('deck.anyPrintingHint'), onSelect: onAnyPrinting },
      { key: 'where', label: set(t('nav.storage'), place && (inOwnBox({ name: deck.name, place }) ? t('deck.inItsBox') : place.name)), onSelect: () => onDialog('where') },
    ].filter(Boolean) },
    { items: [
      { key: 'paste', label: t('deck.pasteList'), onSelect: () => onDialog('import') },
      { key: 'collect', label: t('panel.addOne'), title: t('lists.collectHint'), onSelect: () => onDialog('collect') },
      { key: 'duplicate', label: t('deck.makeCopy'), onSelect: onDuplicate },
    ] },
    { items: [{ key: 'delete', danger: true, label: set(t('deck.deleteThis'), t('deck.deleteSub')), onSelect: onDelete }] },
  ];

  return (
    <div className="deck-page">
      <div className="cards-head deck-head">
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onBack} aria-label={t('deck.backToDecks')} title={t('deck.backToDecks')}>
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <div className="cards-title">
          <h2>{deck.name}</h2>
          <p>{about}</p>
          {deck.description && <p className="deck-description">{deck.description}</p>}
          {out && (
            <p className="deck-out-since">
              <DoorOpen size={15} aria-hidden="true" /> {deck.checked_out_at ? t('deck.status.outSince', { date: new Date(deck.checked_out_at).toLocaleDateString(locale, { month: 'long', day: 'numeric' }) }) : t('deck.status.out')}
            </p>
          )}
        </div>
        <div className="cards-tools">
          {drawsHand && <button type="button" className="btn btn-secondary" onClick={onHand} aria-label={t('deck.drawHand')}><Shuffle size={16} aria-hidden="true" /><span className="decks-wide">{t('deck.drawHand')}</span></button>}
          <button type="button" className="btn btn-secondary decks-wide" onClick={onCopy}><Copy size={16} aria-hidden="true" /> {t('cards.export')}</button>
          <button type="button" className="btn btn-secondary decks-wide" onClick={onTake} disabled={busy}><DoorOpen size={16} aria-hidden="true" /> {takeLabel}</button>
          <MenuButton label={t('deck.more')} buttonClassName="btn btn-secondary btn-icon-only" menuClassName="kebab-dropdown deck-menu" groups={groups}>
            <Ellipsis size={18} aria-hidden="true" />
          </MenuButton>
        </div>
      </div>

      <div className={`deck-columns${takesSide ? ' takes-side' : ''}`}>
        <DeckFinder key={deck.id} game={game} board={addTo} inDeck={inDeck} blocked={blocked} saving={saving} onPut={(card, unowned) => onPut(card, addTo, unowned)} onPreview={onPreview} showToast={showToast} />
        {short > 0 && (
          <button type="button" className="glass-panel deck-banner" onClick={() => document.getElementById('deck-ready')?.scrollIntoView({ block: 'center' })}>
            <CircleAlert size={18} aria-hidden="true" /> {t('deck.status.short', { count: short })} <ChevronRight size={18} aria-hidden="true" />
          </button>
        )}
        <DeckCards
          deck={deck} game={game} rules={rules} board={board} onBoard={onBoard} {...view} locations={locations}
          saving={saving} blocked={blocked} onQty={onQty} onMove={onMove} onCommander={onCommander} onPreview={onPreview}
        />
        <DeckSide deck={deck} game={game} rules={rules} onWant={() => onWant(deck.id)} />
      </div>
    </div>
  );
}
