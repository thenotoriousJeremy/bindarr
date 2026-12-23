import { ArrowDownToLine, ArrowUpDown, ArrowUpFromLine, CircleAlert, Crown, Ellipsis, MapPin, Minus, Plus, Trash2 } from 'lucide-react';
import CardImage from '../CardImage';
import MenuButton from '../MenuButton';
import Price from '../Price';
import { useT } from '../../utils/i18n';
import { displayName } from '../../utils/languages';
import { isSideboard, offersSideboard } from '../../utils/deckRules';
import { cardCost, copiesIn, deckGroups, sideSorted } from '../../utils/deckView';
import { deckGroupLabel, formatCardLocations, missingCopies, rowLocations } from './deckHelpers';

// The open deck's cards: the main deck under its headings and the sideboard
// (#200), one at a time. The open board is where "Put in" adds.
export default function DeckCards({
  deck, game, rules, board, onBoard, by, onBy, view, onView, locations,
  saving, blocked, onQty, onMove, onCommander, onPreview,
}) {
  const { t } = useT();
  const commandZone = !!rules.commander;
  const main = deck.cards.filter(c => !isSideboard(c));
  const side = deck.cards.filter(isSideboard);
  // Drawn where the format keeps one, and whenever the deck has cards in one
  // anyway, so no card it holds is out of sight.
  const keepsSide = offersSideboard(rules.sideboard);
  const showSide = keepsSide || side.length > 0;
  const open = showSide ? board : 'main';
  const groups = open === 'side'
    ? (side.length ? [{ name: 'side', cards: sideSorted(side, game) }] : [])
    : deckGroups(main, { game, commandZone, by, locations });

  const locationsOf = (card) => rowLocations(locations[card.id], card, main.find(c => c.id === card.id));

  const stepper = (card) => {
    const why = blocked(card);
    const sole = card.quantity === 1;
    const less = t(sole ? 'deck.removeFromDeck' : 'deck.decreaseQty');
    const at = isSideboard(card) ? 'side' : 'main';
    return (
      <span className="deck-stepper">
        <button type="button" disabled={saving} onClick={() => onQty(card.id, card.quantity - 1, at)} title={less} aria-label={less}>
          {sole ? <Trash2 size={14} aria-hidden="true" /> : <Minus size={14} aria-hidden="true" />}
        </button>
        <b>{card.quantity}</b>
        {/* Stays pressable when it cannot add, and a press says why (#184). */}
        <button type="button" disabled={saving} onClick={() => onQty(card.id, card.quantity + 1, at)} title={why || t('card.quantityUp')} aria-label={t('card.quantityUp')} aria-disabled={why ? true : undefined}>
          <Plus size={14} aria-hidden="true" />
        </button>
      </span>
    );
  };

  // Moving a copy out of the sideboard is always offered, so a card imported into
  // a format that keeps none can be put right; only a main deck card can lead.
  const more = (card) => {
    const items = [
      (isSideboard(card) || keepsSide) && {
        key: 'move', Icon: isSideboard(card) ? ArrowUpFromLine : ArrowDownToLine,
        label: t(isSideboard(card) ? 'deck.moveToMain' : 'deck.moveToSideboard'), disabled: saving, onSelect: () => onMove(card),
      },
      commandZone && !isSideboard(card) && {
        key: 'commander', Icon: Crown, label: t(card.is_commander ? 'deck.unsetCommander' : 'deck.setCommander'), disabled: saving, onSelect: () => onCommander(card),
      },
    ].filter(Boolean);
    if (!items.length) return <span />;
    return (
      <MenuButton label={t('deck.cardMenu', { name: displayName(card) })} buttonClassName="deck-row-more" groups={[{ items }]}>
        <Ellipsis size={16} aria-hidden="true" />
      </MenuButton>
    );
  };

  const needTitle = (card) => (card.locked_decks
    ? t('deck.unavailableCopiesInDecks', { count: missingCopies(card), decks: card.locked_decks })
    : t('deck.unavailableCopies', { count: missingCopies(card) }));

  const rows = (cards) => (view === 'pictures' ? (
    <ul className="deck-pictures">
      {cards.map(card => (
        <li key={card.id} className={missingCopies(card) > 0 ? 'is-short' : undefined}>
          <button type="button" onClick={() => onPreview(card)} aria-label={displayName(card)}><CardImage card={card} alt="" loading="lazy" /></button>
          {missingCopies(card) > 0 && <span className="deck-need" title={needTitle(card)}>{t('deck.need', { count: missingCopies(card) })}</span>}
          <span>{stepper(card)}{more(card)}</span>
        </li>
      ))}
    </ul>
  ) : (
    <ul className="deck-rows">
      {cards.map(card => {
        const kept = locationsOf(card);
        const cost = cardCost(card, game);
        const need = missingCopies(card);
        return (
          <li key={card.id}>
            <button type="button" className="deck-thumb" onClick={() => onPreview(card)} aria-label={`${t('deck.previewArt')}: ${displayName(card)}`}>
              <CardImage card={card} alt="" loading="lazy" />
            </button>
            <span className="deck-name">
              <span>{displayName(card)}{!!card.is_commander && !isSideboard(card) && <Crown size={14} aria-label={t('deck.group.commander')} />}</span>
              <small className="decks-wide">{card.set_name} · #{card.number}</small>
              <small className="decks-narrow">{[cost != null && t('deck.costs', { value: cost }), card.price_trend > 0 && <Price key="price" value={card.price_trend * card.quantity} currency={card.price_currency} />].filter(Boolean).map((part, i) => <span key={i}>{i > 0 && ', '}{part}</span>)}</small>
              {kept.length > 0 && (
                <small className="deck-kept" title={formatCardLocations(kept)}><MapPin size={11} aria-hidden="true" /> {formatCardLocations(kept)}</small>
              )}
              {need > 0 && <small className="deck-need decks-narrow">{t('deck.needMore', { count: need })}</small>}
            </span>
            {need > 0
              ? <span className="deck-need decks-wide" title={needTitle(card)}><CircleAlert size={14} aria-hidden="true" /> {t('deck.need', { count: need })}</span>
              : <span className="decks-wide" />}
            <span className="deck-cost decks-wide">{cost != null && <i title={t('deck.costs', { value: cost })}>{cost}</i>}</span>
            <span className="deck-price decks-wide">{card.price_trend > 0 && <Price value={card.price_trend * card.quantity} currency={card.price_currency} />}</span>
            {stepper(card)}
            {more(card)}
          </li>
        );
      })}
    </ul>
  ));

  const tab = (name, label) => (
    <button type="button" className="finder-chip" aria-pressed={open === name} onClick={() => onBoard(name)}>{label}</button>
  );
  const picked = (on, label) => (on ? <b>{label}</b> : label);

  return (
    <section className="glass-panel deck-cards" aria-label={t('deck.mainDeck')}>
      <div className="deck-cards-head">
        <div>
          {tab('main', t('deck.tabMain', { count: copiesIn(main, game) }))}
          {showSide && tab('side', t('deck.tabSide', { count: copiesIn(side, game) }))}
        </div>
        <MenuButton
          label={t('deck.sortAndView')}
          buttonClassName="finder-chip"
          groups={[
            { items: ['kind', 'place'].map(key => ({ key, label: picked(by === key, t(key === 'kind' ? 'deck.byKind' : 'deck.byPlace')), onSelect: () => onBy(key) })) },
            { items: ['list', 'pictures'].map(key => ({ key, label: picked(view === key, t(key === 'list' ? 'deck.showList' : 'deck.showPictures')), onSelect: () => onView(key) })) },
          ]}
        >
          <ArrowUpDown size={15} aria-hidden="true" /> {t(by === 'kind' ? 'deck.byKind' : 'deck.byPlace')}
        </MenuButton>
      </div>

      {!groups.length ? (
        <p className="home-note">
          {open === 'main' ? t('deck.emptyDeck') : rules.sideboard?.companionOnly ? t('deck.sideboardEmptyCompanion', { format: rules.format }) : t('deck.sideboardEmpty')}
        </p>
      ) : groups.map(group => (
        <div key={group.name}>
          {group.name !== 'side' && (
            <h3>
              {group.name === 'location' ? t('deck.locationGroup') : deckGroupLabel(t, group.name)}
              <span>{group.cards.reduce((n, c) => n + c.quantity, 0)}</span>
            </h3>
          )}
          {rows(group.cards)}
        </div>
      ))}
    </section>
  );
}
