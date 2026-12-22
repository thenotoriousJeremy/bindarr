import { Plus, Trash2, X, ChevronLeft, Play, Search, LogOut, PackageCheck, LayoutGrid, List, Download, Upload, Eye, AlertTriangle, SlidersHorizontal, MapPin, Crown, ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { displayName } from '../../utils/languages';
import ScryfallSyntaxHelp from '../ScryfallSyntaxHelp';
import Modal from '../Modal';
import { onActivateKey } from '../../utils/a11y';
import { gameOptions, showGamePicker } from '../../utils/games';
import CardImage from '../CardImage';
import DeckListActions from '../DeckListActions';
import { useT } from '../../utils/i18n';
import { formatNames, supportsAnyPrinting, isOutsideDeck, isSideboard, offersSideboard } from '../../utils/deckRules';
import AnyPrintingField from './AnyPrintingField';
import DeckHealth from './DeckHealth';
import DeckStats from './DeckStats';
import {
  newDeckDefaults, missingCopies, formatCardLocations, rowLocations, locationCollator,
  DECK_CATEGORIES, cardGroup as cardGroupFor, groupOrder, deckCategoryLabel, deckGroupLabel,
} from './deckHelpers';
import './DeckEditor.css';

// The open deck: its properties dialog, header and actions, the card search, the
// card list and its sideboard, and the Deck Health and statistics column. All state
// and handlers are DeckBuilder's; this only draws them.
export default function DeckEditor({
  activeDeck, deckGame, deckRules, showToast,
  deckDraft, setDeckDraft, handleSaveDeckProperties,
  openDeck, setShowExportModal, setShowImportModal, loadDeckDetails, onCollectionChanged,
  checkingOut, handleCheckout, handleReturn, startSimulator,
  deckSearchGame, setDeckSearchGame, searchQuery, setSearchQuery, searching, searchResults, handleSearchCards,
  savingCard, atCopyLimit, copyLimitText, handleAddCardToDeck, handleUpdateCardQty, handleToggleCommander,
  addBoard = 'main', setAddBoard = () => {}, handleMoveCard = () => {},
  cardDisplayMode, setCardDisplayMode, deckCardSortBy, setDeckCardSortBy, deckCardLocations, setPreviewCard,
}) {
  const { t } = useT();
  const hasCommandZone = !!deckRules.commander;
  const cardGroup = (card) => cardGroupFor(deckGame, card);
  const GROUP_ORDER = groupOrder(deckGame);

  // The main deck and its sideboard (#200). The sideboard is drawn when the format
  // keeps one, and whenever the deck has one anyway (a list imported into a game
  // that keeps none), so no card it holds is out of sight; cards are added to it,
  // and moved into it, only where the format keeps one.
  const mainCards = activeDeck.cards.filter(c => !isSideboard(c));
  const sideCards = activeDeck.cards.filter(isSideboard);
  const keepsSideboard = offersSideboard(deckRules.sideboard);
  const showSideboard = keepsSideboard || sideCards.length > 0;
  const boardOf = (card) => (isSideboard(card) ? 'side' : 'main');
  const addTo = keepsSideboard ? addBoard : 'main';
  // A card's copies in both boards: the copies owned go to the two together.
  const copiesInDeck = (cardId) => activeDeck.cards.filter(c => c.id === cardId).reduce((n, c) => n + c.quantity, 0);

  // `name` is the group's key (the English card type the cards are matched on);
  // `label` is its heading.
  const deckCardGroups = activeDeck && deckCardSortBy === 'location'
    ? [{
        name: 'location',
        label: t('deck.locationGroup'),
        cards: [...mainCards].sort((a, b) => {
          const aLocation = deckCardLocations[a.id]?.find(location => location.location_id);
          const bLocation = deckCardLocations[b.id]?.find(location => location.location_id);
          if (!aLocation) return bLocation ? 1 : displayName(a).localeCompare(displayName(b));
          if (!bLocation) return -1;
          return locationCollator.compare(aLocation.location_name, bLocation.location_name)
            || locationCollator.compare(aLocation.compartment_display || '', bLocation.compartment_display || '')
            || (aLocation.position || 0) - (bLocation.position || 0)
            || displayName(a).localeCompare(displayName(b));
        })
      }]
    : [
        // A deck's commanders head the list, ahead of their card types.
        ...(hasCommandZone ? [{ name: 'Commander', label: deckGroupLabel(t, 'Commander'), cards: mainCards.filter(card => card.is_commander) }] : []),
        ...GROUP_ORDER.map(name => ({
          name,
          label: deckGroupLabel(t, name),
          cards: mainCards.filter(card => !(hasCommandZone && card.is_commander)
            && cardGroup(card).toLowerCase() === name.toLowerCase())
        })),
      ];
  // The sideboard is one list, in the order the main deck's groups come in.
  const groupIndex = (card) => {
    const at = GROUP_ORDER.findIndex(name => name.toLowerCase() === cardGroup(card).toLowerCase());
    return at === -1 ? GROUP_ORDER.length : at;
  };
  const sortedSide = [...sideCards].sort((a, b) => groupIndex(a) - groupIndex(b) || displayName(a).localeCompare(displayName(b)));

  // Tokens kept in the list are no part of the deck's count (#184), and the
  // sideboard is counted on its own.
  const countOf = (cards) => cards.reduce((sum, c) => sum + (isOutsideDeck(c, deckGame) ? 0 : c.quantity), 0);
  const totalDeckCardsCount = countOf(mainCards);
  const sideboardCount = countOf(sideCards);
  const sideboardMax = deckRules.sideboard?.max ?? null;
  const targetDeckCardsCount = activeDeck?.target_size || 60;

  // Why "+" cannot add another copy, or null when it can. The button stays live and
  // a click says why (DeckBuilder's handleUpdateCardQty), rather than a disabled
  // "+" that did nothing when pressed (#184).
  const moreBlockedBy = (card) => {
    if (copiesInDeck(card.id) >= (card.owned_qty || 0)) return t('deck.errOwnedLimit', { count: card.owned_qty || 0, name: displayName(card) });
    if (atCopyLimit(card)) return copyLimitText(card);
    return null;
  };

  // The cost a list row shows beside the name: Magic's mana value, the other
  // games' cost. Not for lands and tokens, whose 0 says nothing.
  const costLabel = (card) => {
    if (card.cmc == null || card.cmc === '') return null;
    const group = cardGroup(card);
    if (group === 'Land' || group === 'Token' || group === 'Rune' || group === 'Battlefield') return null;
    const value = Number(card.cmc);
    if (!Number.isFinite(value)) return null;
    return deckGame === 'mtg'
      ? { text: t('deck.manaValue', { value }), title: t('deck.manaValueTitle', { value }) }
      : { text: t('deck.costValue', { value }), title: t('deck.costValue', { value }) };
  };

  // The arrow that moves one copy to the other board: into the sideboard where the
  // format keeps one, and back out of it always, so a card imported into a deck
  // whose format keeps none can be put right.
  const moveLabel = (card) => t(isSideboard(card) ? 'deck.moveToMain' : 'deck.moveToSideboard');
  const canMove = (card) => isSideboard(card) || keepsSideboard;
  const moveIcon = (card) => (isSideboard(card) ? ArrowUpFromLine : ArrowDownToLine);
  // Where a row's own copies are: a card in both boards splits its pull list.
  const locationsOf = (card) => rowLocations(deckCardLocations[card.id], card, mainCards.find(c => c.id === card.id));

  // A list of deck cards, as rows or as a grid, in either board. Only a main deck
  // card can lead the deck, so only those carry the crown.
  const renderCards = (list) => (cardDisplayMode === 'grid' ? (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '0.75rem' }}>
      {list.map(card => {
        const Arrow = moveIcon(card);
        const locations = locationsOf(card);
        return (
          <div key={card.id} style={{ position: 'relative', borderRadius: '6px', overflow: 'hidden', border: missingCopies(card) > 0 ? '2px solid var(--accent-red)' : '1px solid var(--border-glass)', background: missingCopies(card) > 0 ? 'rgba(127,29,29,0.16)' : 'rgba(0,0,0,0.3)', display: 'flex', flexDirection: 'column', transition: 'transform 0.15s' }}>
            <div style={{ position: 'relative', width: '100%', aspectRatio: 0.718, cursor: 'pointer' }} role="button" tabIndex={0} onClick={() => setPreviewCard(card)} onKeyDown={onActivateKey(() => setPreviewCard(card))}>
              <CardImage card={card} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              {/* The copy count sits in the bar below, not on the art,
                  where it hid Magic's mana cost (#184). */}
              {missingCopies(card) > 0 && (
                <span style={{ position: 'absolute', top: '4px', left: '4px', background: 'rgba(127,29,29,0.92)', color: '#fff', fontSize: '0.75rem', fontWeight: 800, padding: '2px 5px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', gap: '2px' }} title={card.locked_decks || t('deck.unavailableCopies', { count: missingCopies(card) })}>
                  <AlertTriangle size={10} /> {missingCopies(card)}
                </span>
              )}
            </div>
            {locations.length > 0 && (
              <div title={formatCardLocations(locations)} style={{ display: 'flex', alignItems: 'center', gap: '3px', padding: '4px 5px 0', fontSize: '0.75rem', color: 'var(--text-secondary)', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                <MapPin size={10} /> <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatCardLocations(locations)}</span>
              </div>
            )}
            <div style={{ padding: '4px', display: 'flex', justifyContent: 'center', background: 'rgba(0,0,0,0.5)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexWrap: 'wrap', justifyContent: 'center' }}>
                <button className={`btn ${card.quantity === 1 ? 'btn-danger' : 'btn-secondary'} btn-icon-only`} style={{ width: '28px', height: '28px', fontSize: '0.75rem', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }} disabled={savingCard} onClick={() => handleUpdateCardQty(card.id, card.quantity - 1, boardOf(card))} title={t(card.quantity === 1 ? 'deck.removeFromDeck' : 'deck.decreaseQty')} aria-label={t(card.quantity === 1 ? 'deck.removeFromDeck' : 'deck.decreaseQty')}>
                  {card.quantity === 1 ? <Trash2 size={10} /> : '-'}
                </button>
                <span style={{ minWidth: '22px', textAlign: 'center', color: 'var(--accent-yellow)', fontSize: '0.75rem', fontWeight: 800 }}>
                  {t('deck.quantityBadge', { count: card.quantity })}
                </span>
                <button className="btn btn-secondary btn-icon-only" style={{ width: '28px', height: '28px', fontSize: '0.75rem', padding: 0, opacity: moreBlockedBy(card) ? 0.45 : undefined }} disabled={savingCard} onClick={() => handleUpdateCardQty(card.id, card.quantity + 1, boardOf(card))} title={moreBlockedBy(card) || t('card.quantityUp')} aria-label={t('card.quantityUp')} aria-disabled={moreBlockedBy(card) ? true : undefined}>+</button>
                {hasCommandZone && !isSideboard(card) && (
                  <button className={`btn ${card.is_commander ? 'btn-primary' : 'btn-secondary'} btn-icon-only`} style={{ width: '28px', height: '28px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }} disabled={savingCard} onClick={() => handleToggleCommander(card)} title={t(card.is_commander ? 'deck.unsetCommander' : 'deck.setCommander')} aria-label={t('deck.setCommander')} aria-pressed={!!card.is_commander}>
                    <Crown size={10} />
                  </button>
                )}
                {canMove(card) && (
                  <button className="btn btn-secondary btn-icon-only" style={{ width: '28px', height: '28px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }} disabled={savingCard} onClick={() => handleMoveCard(card)} title={moveLabel(card)} aria-label={moveLabel(card)}>
                    <Arrow size={10} />
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  ) : (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
      {list.map(card => {
        const Arrow = moveIcon(card);
        const locations = locationsOf(card);
        return (
          // Wraps so a wide warning drops the controls to their own
          // line instead of squeezing the name to nothing; the
          // name's 10rem basis is what decides when to wrap.
          <div key={card.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', padding: '0.5rem 0.75rem', background: missingCopies(card) > 0 ? 'rgba(127,29,29,0.16)' : 'rgba(255,255,255,0.01)', borderRadius: 'var(--radius-sm)', border: missingCopies(card) > 0 ? '1px solid var(--accent-red)' : '1px solid var(--border-glass)', gap: '0.6rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', minWidth: 0, flex: '1 1 10rem' }} role="button" tabIndex={0} onClick={() => setPreviewCard(card)} onKeyDown={onActivateKey(() => setPreviewCard(card))}>
              <CardImage card={card} style={{ width: '32px', height: '44px', objectFit: 'cover', borderRadius: '2px', flexShrink: 0 }} />
              <div style={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.4rem', minWidth: 0 }}>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-strong)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{displayName(card)}</div>
                  {costLabel(card) && (
                    <span title={costLabel(card).title} style={{ flexShrink: 0, fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', background: 'var(--surface-2)', border: '1px solid var(--border-glass)', borderRadius: '4px', padding: '0 4px' }}>
                      {costLabel(card).text}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{card.set_name} • #{card.number}</div>
                {locations.length > 0 && (
                  <div title={formatCardLocations(locations)} style={{ display: 'flex', alignItems: 'center', gap: '3px', fontSize: '0.75rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <MapPin size={11} /> {formatCardLocations(locations)}
                  </div>
                )}
              </div>
            </div>

            {/* The warning names every checked-out deck holding the
                card, so it is unbounded: it truncates (full text in
                the tooltip) rather than setting the row's width. */}
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: '0.75rem', minWidth: 0, marginLeft: 'auto' }}>
              {missingCopies(card) > 0 && (
                <span style={{ color: 'var(--accent-red)', fontSize: '0.75rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px', minWidth: 0, maxWidth: '14rem' }} title={card.locked_decks ? t('deck.unavailableCopiesInDecks', { count: missingCopies(card), decks: card.locked_decks }) : t('deck.unavailableCopies', { count: missingCopies(card) })}>
                  <AlertTriangle size={13} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{card.locked_decks ? t('deck.unavailableCopiesInDecks', { count: missingCopies(card), decks: card.locked_decks }) : t('deck.unavailableCopies', { count: missingCopies(card) })}</span>
                </span>
              )}
              {hasCommandZone && !isSideboard(card) && (
                <button
                  className={`btn ${card.is_commander ? 'btn-primary' : 'btn-secondary'} btn-icon-only`}
                  style={{ width: '28px', height: '28px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                  disabled={savingCard}
                  onClick={() => handleToggleCommander(card)}
                  title={t(card.is_commander ? 'deck.unsetCommander' : 'deck.setCommander')}
                  aria-label={t('deck.setCommander')}
                  aria-pressed={!!card.is_commander}
                >
                  <Crown size={12} />
                </button>
              )}
              {canMove(card) && (
                <button
                  className="btn btn-secondary btn-icon-only"
                  style={{ width: '28px', height: '28px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                  disabled={savingCard}
                  onClick={() => handleMoveCard(card)}
                  title={moveLabel(card)}
                  aria-label={moveLabel(card)}
                >
                  <Arrow size={12} />
                </button>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'var(--surface-2)', padding: '2px', borderRadius: '4px', border: '1px solid var(--border-glass)', flexShrink: 0 }}>
                <button
                  className={`btn ${card.quantity === 1 ? 'btn-danger' : 'btn-secondary'} btn-icon-only`}
                  style={{ width: '28px', height: '28px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  disabled={savingCard}
                  onClick={() => handleUpdateCardQty(card.id, card.quantity - 1, boardOf(card))}
                  title={t(card.quantity === 1 ? 'deck.removeFromDeck' : 'deck.decreaseQty')}
                  aria-label={t(card.quantity === 1 ? 'deck.removeFromDeck' : 'deck.decreaseQty')}
                >
                  {card.quantity === 1 ? <Trash2 size={11} /> : '-'}
                </button>
                <span style={{ padding: '0 0.4rem', fontSize: '0.85rem', fontWeight: 700, minWidth: '18px', textAlign: 'center', color: 'var(--text-strong)' }}>{card.quantity}</span>
                <button
                  className="btn btn-secondary btn-icon-only"
                  style={{ width: '28px', height: '28px', padding: 0, opacity: moreBlockedBy(card) ? 0.45 : undefined }}
                  disabled={savingCard}
                  onClick={() => handleUpdateCardQty(card.id, card.quantity + 1, boardOf(card))}
                  title={moreBlockedBy(card) || t('card.quantityUp')}
                  aria-label={t('card.quantityUp')}
                  aria-disabled={moreBlockedBy(card) ? true : undefined}
                >
                  +
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  ));

  return (
    <div className="deck-editor" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* Header */}
      {deckDraft && (
        <Modal onClose={() => setDeckDraft(null)} label={t('deck.editProperties')} closeOnBackdrop={false}
          className="glass-panel deck-dialog" style={{ width: '480px', maxWidth: '100%', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>{t('deck.editProperties')}</h3>
              <button className="btn btn-secondary btn-icon-only" onClick={() => setDeckDraft(null)} aria-label={t('common.close')}><X size={15} /></button>
            </div>
            <label className="form-group" style={{ margin: 0 }}>
              {t('deck.deckName')}
              <input className="input-control" value={deckDraft.name} onChange={(event) => setDeckDraft({ ...deckDraft, name: event.target.value })} />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: '0.75rem' }}>
              <label className="form-group" style={{ margin: 0 }}>
                {t('deck.format')}
                <select className="input-control" value={deckDraft.format} onChange={(event) => setDeckDraft({ ...deckDraft, format: event.target.value })}>
                  {/* A format saved before the lists existed stays selectable. */}
                  {[...new Set([...formatNames(deckGame), deckDraft.format].filter(Boolean))].map(format => <option key={format} value={format}>{format}</option>)}
                </select>
              </label>
              <label className="form-group" style={{ margin: 0 }}>
                {t('deck.targetSize')}
                <input type="number" min="1" max="300" className="input-control" value={deckDraft.target_size} onChange={(event) => setDeckDraft({ ...deckDraft, target_size: event.target.value })} />
              </label>
            </div>
            {supportsAnyPrinting(deckGame) && (
              <AnyPrintingField t={t} checked={!!deckDraft.any_printing} onChange={(checked) => setDeckDraft({ ...deckDraft, any_printing: checked })} />
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '0.75rem', alignItems: 'end' }}>
              <label className="form-group" style={{ margin: 0 }}>
                {t('deck.category')}
                <select className="input-control" value={deckDraft.category} onChange={(event) => setDeckDraft({ ...deckDraft, category: event.target.value })}>
                  {DECK_CATEGORIES.map(category => <option key={category} value={category}>{deckCategoryLabel(t, category)}</option>)}
                </select>
              </label>
              <label className="form-group" style={{ margin: 0 }}>
                {t('deck.accentColor')}
                <input type="color" value={deckDraft.accent_color} onChange={(event) => setDeckDraft({ ...deckDraft, accent_color: event.target.value })} style={{ display: 'block', width: '42px', height: '38px', padding: 0, border: 0, background: 'none' }} />
              </label>
            </div>
            <label className="form-group" style={{ margin: 0 }}>
              {t('deck.descriptionOptional')}
              <textarea className="input-control" style={{ minHeight: '80px', resize: 'vertical' }} value={deckDraft.description} onChange={(event) => setDeckDraft({ ...deckDraft, description: event.target.value })} />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button className="btn btn-secondary" onClick={() => setDeckDraft(null)}>{t('common.cancel')}</button>
              <button className="btn btn-primary" disabled={!deckDraft.name.trim()} onClick={handleSaveDeckProperties}>{t('deck.saveProperties')}</button>
            </div>
        </Modal>
      )}

      <div className="glass-panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', position: 'relative', overflow: 'hidden' }}>
        
        {/* Checked out banner */}
        {activeDeck.checked_out ? (
          <div style={{
            position: 'absolute',
            top: 0, left: 0, right: 0,
            height: '4px',
            background: 'linear-gradient(90deg, var(--accent-yellow), #f59e0b, var(--accent-yellow))',
            backgroundSize: '200% auto',
            animation: 'shimmer-gold 2s linear infinite'
          }} />
        ) : null}

        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', minWidth: 0, overflowWrap: 'anywhere' }}>
          <button type="button" className="btn btn-secondary btn-icon-only" onClick={() => openDeck(null)} style={{ borderRadius: '50%' }} aria-label={t('deck.backToDecks')} title={t('deck.backToDecks')}>
            <ChevronLeft size={16} />
          </button>
          <div>
            <h2 style={{ fontSize: '1.25rem', color: 'var(--text-strong)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {activeDeck.name}
              <span style={{ fontSize: '0.8rem', color: totalDeckCardsCount === targetDeckCardsCount ? 'var(--type-grass)' : 'var(--accent-yellow)', fontWeight: 600 }}>
                ({t('deck.cardsOfTarget', { total: totalDeckCardsCount, count: targetDeckCardsCount })}
                {sideboardCount > 0 && ` ${t('deck.plusSideboard', { count: sideboardCount })}`})
              </span>
              {activeDeck.checked_out ? (
                <span style={{
                  fontSize: '0.75rem',
                  background: 'rgba(234,179,8,0.15)',
                  border: '1px solid var(--accent-yellow-glow)',
                  color: 'var(--accent-yellow)',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                  textTransform: 'uppercase',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}>
                  🎮 {t('deck.inPlayShort')}
                </span>
              ) : null}
            </h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{activeDeck.description || t('deck.customBuild')}</p>
            {!!activeDeck.checked_out && activeDeck.checked_out_at && (
              <p style={{ color: 'var(--accent-yellow)', fontSize: '0.75rem', marginTop: '2px' }}>
                {t('deck.checkedOutSince', { date: new Date(activeDeck.checked_out_at).toLocaleString() })}
              </p>
            )}
          </div>
        </div>

        <div className="deck-actions">
          <button
            className="btn btn-secondary"
            onClick={() => setDeckDraft({
              name: activeDeck.name,
              description: activeDeck.description || '',
              format: activeDeck.format || newDeckDefaults(activeDeck.game).format,
              category: activeDeck.category || 'Competitive',
              accent_color: activeDeck.accent_color || '#eab308',
              target_size: activeDeck.target_size || newDeckDefaults(activeDeck.game).targetSize,
              any_printing: !!activeDeck.any_printing
            })}
            style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
          >
            <SlidersHorizontal size={14} /> {t('deck.editProperties')}
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => setShowExportModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
            title={t('deck.exportHint')}
          >
            <Download size={14} /> {t('deck.export')}
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => setShowImportModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
            title={t('deck.importHint')}
          >
            <Upload size={14} /> {t('deck.import')}
          </button>
          {/* Adding the deck's cards changes the collection the other tabs show:
              DeckBuilder's onCollectionChanged tells App, then reloads this deck. */}
          <DeckListActions deck={activeDeck} showToast={showToast} onCollectionChanged={onCollectionChanged || (() => loadDeckDetails(activeDeck.id))} />
          {/* Checkout / Return button */}
          {activeDeck.checked_out ? (
            <button
              className="btn btn-secondary"
              onClick={() => handleReturn(activeDeck)}
              disabled={checkingOut}
              style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', border: '1px solid var(--accent-yellow-glow)', color: 'var(--accent-yellow)' }}
            >
              <PackageCheck size={14} /> {t('deck.returnToStorage')}
            </button>
          ) : (
            <button
              className="btn btn-secondary"
              onClick={() => handleCheckout(activeDeck)}
              disabled={checkingOut}
              style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <LogOut size={14} /> {t('deck.checkOutForPlay')}
            </button>
          )}
          <button className="btn btn-primary" onClick={startSimulator} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <Play size={14} /> {t('deck.drawSimulator')}
          </button>
        </div>
      </div>

      {/* Checked out info banner */}
      {!!activeDeck.checked_out && (
        <div style={{
          background: 'rgba(234,179,8,0.06)',
          border: '1px solid rgba(234,179,8,0.25)',
          borderRadius: 'var(--radius-md)',
          padding: '0.85rem 1.25rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.75rem',
          fontSize: '0.85rem',
          color: 'var(--accent-yellow)'
        }}>
          <span style={{ fontSize: '1.25rem' }}>🎮</span>
          <div>
            <strong>{t('deck.checkedOutBanner')}</strong>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
              {t('deck.checkedOutHint')}
            </div>
          </div>
        </div>
      )}

      {/* Every level here opts out of min-width:auto (minmax(0, 1fr) on the
          track, minWidth 0 on both columns). Without that, any row's
          min-content (a nowrap warning, the search form) and each chart's
          fixed-px svg width let the columns outgrow the page: on a phone
          the deck list ran off the right edge, and tapping a "+" scrolled
          the clipped page sideways, so the deck appeared to creep left as
          copies were added (#89). The charts also could never shrink back
          once they had measured wide. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '1.5rem', alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: '1.5rem' }}>

          {/* Left Column: Deck Card List */}
          <div style={{ flex: '2 1 500px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            
            {/* Search & Quick Add to Deck */}
            <div className="glass-panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: '0.95rem', color: 'var(--text-strong)', margin: 0 }}>{t('deck.addCardsTitle')}</h3>
                {showGamePicker() && (
                  <div className="sub-nav-tabs" style={{ margin: 0 }}>
                    {gameOptions().map(({ value, short }) => (
                      <button
                        key={value}
                        type="button"
                        className={`sub-nav-tab ${deckSearchGame === value ? 'active' : ''}`}
                        style={{ padding: '0.3rem 0.7rem', fontSize: '0.75rem' }}
                        onClick={() => setDeckSearchGame(value)}
                      >
                        {short}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <form onSubmit={handleSearchCards} className="deck-card-search">
                <input
                  type="text"
                  className="input-control"
                  placeholder={t('deck.searchPlaceholder')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  // An input's intrinsic width (~20 chars) is otherwise its
                  // flex minimum, which pushed Browse past a phone's edge.
                  style={{ flex: '1 1 12rem', minWidth: 0 }}
                />
                <button type="submit" className="btn btn-primary" style={{ padding: '0.5rem 1rem' }} title={t('shared.search')} aria-label={t('shared.search')}>
                  <Search size={16} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-secondary" onClick={(e) => handleSearchCards(e, true)} style={{ padding: '0.5rem 0.9rem', fontSize: '0.75rem', whiteSpace: 'nowrap' }} title={t('deck.browseHint')}>
                  {t('deck.browseCollection')}
                </button>
              </form>
              {deckSearchGame === 'mtg' && (
                <div style={{ marginTop: '0.5rem' }}><ScryfallSyntaxHelp context="deck" /></div>
              )}
              {/* Which board "+" adds to, where the format keeps a sideboard. */}
              {keepsSideboard && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.6rem', flexWrap: 'wrap' }}>
                  <span id="deck-add-board" style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{t('deck.addTo')}</span>
                  <div className="sub-nav-tabs" role="group" aria-labelledby="deck-add-board" style={{ margin: 0 }}>
                    {[{ board: 'main', label: t('deck.mainDeck') }, { board: 'side', label: t('deck.sideboard') }].map(({ board, label }) => (
                      <button
                        key={board}
                        type="button"
                        className={`sub-nav-tab ${addTo === board ? 'active' : ''}`}
                        style={{ padding: '0.3rem 0.7rem', fontSize: '0.75rem' }}
                        aria-pressed={addTo === board}
                        onClick={() => setAddBoard(board)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Search Results list */}
              {searching ? (
                <div className="spinner" style={{ margin: '1rem auto' }}></div>
              ) : searchResults.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginTop: '1rem', maxHeight: '240px', overflowY: 'auto', background: 'rgba(0,0,0,0.15)', padding: '0.5rem', borderRadius: 'var(--radius-sm)' }}>
                  {searchResults.map(card => {
                      // Both boards' copies: the copies owned go to the two together.
                      const qtyInDeck = copiesInDeck(card.id);
                      const ownedQty = card.owned_qty || 0;
                      const isAtMaxOwned = qtyInDeck >= ownedQty;
                      const isAtRuleMax = atCopyLimit(card);
                      const disabledAdd = savingCard || isAtMaxOwned || isAtRuleMax;

                      return (
                        <div key={card.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.35rem 0.5rem', background: 'rgba(255,255,255,0.02)', borderRadius: '4px', border: '1px solid var(--border-glass)', gap: '0.5rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', minWidth: 0, flex: 1 }} role="button" tabIndex={0} onClick={() => setPreviewCard(card)} onKeyDown={onActivateKey(() => setPreviewCard(card))}>
                            <CardImage card={card} loading="lazy" style={{ width: '24px', height: '33px', objectFit: 'cover', borderRadius: '2px', flexShrink: 0 }} />
                            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1, overflow: 'hidden' }}>
                              <span style={{ fontSize: '0.8rem', color: 'var(--text-strong)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName(card)} ({card.set_name} • #{card.number})</span>
                              <span style={{ fontSize: '0.75rem', color: isAtMaxOwned ? 'var(--accent-red)' : 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t('deck.ownedInDeck', { owned: ownedQty, inDeck: qtyInDeck })}</span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
                            <button className="btn btn-secondary btn-icon-only deck-result-button" style={{ padding: '0.2rem' }} onClick={() => setPreviewCard(card)} title={t('deck.previewArt')} aria-label={t('deck.previewArt')}>
                              <Eye size={12} />
                            </button>
                            <button className="btn btn-primary btn-icon-only deck-result-button" style={{ padding: '0.2rem' }} disabled={disabledAdd} onClick={() => handleAddCardToDeck(card, addTo)} title={isAtRuleMax ? copyLimitText(card) : t(isAtMaxOwned ? 'deck.notEnoughOwned' : (addTo === 'side' ? 'deck.addOneSide' : 'deck.addOne'))} aria-label={t(addTo === 'side' ? 'deck.addOneSide' : 'deck.addOne')}>
                              <Plus size={12} />
                            </button>
                          </div>
                        </div>
                      );
                  })}
                </div>
              )}
            </div>

            {/* Deck Cards Header & Display Mode Toggle */}
            <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h3 style={{ fontSize: '1rem', color: 'var(--text-strong)', borderLeft: '3px solid var(--accent-red)', paddingLeft: '0.5rem', margin: 0 }}>
                  {showSideboard
                    ? t('deck.mainDeckHeading', { total: totalDeckCardsCount, target: targetDeckCardsCount })
                    : t('deck.deckCardsHeading', { total: totalDeckCardsCount, target: targetDeckCardsCount })}
                </h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'var(--surface-2)', padding: '2px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
                  <button
                    type="button"
                    className={`btn ${cardDisplayMode === 'list' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '4px' }}
                    onClick={() => setCardDisplayMode('list')}
                    aria-pressed={cardDisplayMode === 'list'}
                  >
                    <List size={12} /> {t('deck.viewList')}
                  </button>
                  <button
                    type="button"
                    className={`btn ${cardDisplayMode === 'grid' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '4px' }}
                    onClick={() => setCardDisplayMode('grid')}
                    aria-pressed={cardDisplayMode === 'grid'}
                  >
                    <LayoutGrid size={12} /> {t('deck.viewGrid')}
                  </button>
                </div>
                <select
                  className="select-control"
                  value={deckCardSortBy}
                  onChange={(e) => setDeckCardSortBy(e.target.value)}
                  aria-label={t('collection.sortBy')}
                  style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', height: 'auto' }}
                >
                  <option value="type">{t('deck.sortByType')}</option>
                  <option value="location">{t('collection.fLocation')}</option>
                </select>
              </div>
              
              {mainCards.length === 0 ? (
                <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', textAlign: 'center', padding: '2rem 0' }}>{t('deck.emptyDeck')}</p>
              ) : (
                deckCardGroups.map(({ name: supertype, label, cards: list }) => {
                  if (list.length === 0) return null;
                  const sum = list.reduce((total, c) => total + c.quantity, 0);

                  return (
                    <div key={supertype} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      <h4 style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.25rem', display: 'flex', justifyContent: 'space-between' }}>
                        <span>{label}</span>
                        <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{sum}</span>
                      </h4>
                      {renderCards(list)}
                    </div>
                  );
                })
              )}

              {/* The sideboard, under the main deck and counted on its own. */}
              {showSideboard && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', borderTop: '1px solid var(--border-glass)', paddingTop: '1rem' }}>
                  <h3 style={{ fontSize: '1rem', color: 'var(--text-strong)', borderLeft: '3px solid var(--accent-blue)', paddingLeft: '0.5rem', margin: 0 }}>
                    {sideboardMax > 0
                      ? t('deck.sideboardHeading', { count: sideboardCount, max: sideboardMax })
                      : t('deck.sideboardHeadingOpen', { count: sideboardCount })}
                  </h3>
                  {sortedSide.length === 0 ? (
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>
                      {deckRules.sideboard?.companionOnly
                        ? t('deck.sideboardEmptyCompanion', { format: deckRules.format })
                        : t('deck.sideboardEmpty')}
                    </p>
                  ) : renderCards(sortedSide)}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Statistics, Mana Curve & Deck Health */}
          <div style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            
            {/* Deck Health & Summary Status */}
            <DeckHealth activeDeck={activeDeck} deckGame={deckGame} deckRules={deckRules} totalDeckCardsCount={totalDeckCardsCount} targetDeckCardsCount={targetDeckCardsCount}
              sideboardCount={showSideboard ? sideboardCount : null} />

            {/* Statistics & charts */}
            <DeckStats activeDeck={activeDeck} deckGame={deckGame} />
          </div>

        </div>
      </div>
    </div>
  );
}
