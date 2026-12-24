import { useState } from 'react';
import DeckDialog from './DeckDialog';
import CardImage from '../CardImage';
import { shuffleArray } from '../../utils/shuffle';
import { isOutsideDeck, isSideboard } from '../../utils/deckRules';
import { usualLands } from '../../utils/deckView';
import { displayName } from '../../utils/languages';
import { useT } from '../../utils/i18n';
import { cardGroup } from './deckHelpers';

const HAND = 7;
const PRIZES = 6;

// "Draw a hand" from the shuffled main deck: tokens kept in the list are never
// shuffled in (#184), and a game starts without its sideboard. Pokémon sets six
// prizes aside, when there are cards enough.
export default function DeckHandDialog({ deck, game, onClose, onPreview }) {
  const { t } = useT();
  const shuffled = () => shuffleArray(deck.cards.filter(c => !isOutsideDeck(c, game) && !isSideboard(c))
    .flatMap(c => Array.from({ length: c.quantity }, () => c)));
  const deal = (library, mulligans) => {
    const size = Math.max(1, HAND - mulligans);
    const prizes = game !== 'mtg' && library.length >= size + PRIZES ? PRIZES : 0;
    return { library, mulligans, size, prizes, drawn: 0 };
  };
  const [state, setState] = useState(() => deal(shuffled(), 0));
  const { library, mulligans, size, prizes, drawn } = state;
  const start = library.slice(0, size);
  // The library is laid out as [hand][prizes][rest]; a draw comes off the rest.
  const hand = [...start, ...library.slice(size + prizes, size + prizes + drawn)];
  const left = Math.max(0, library.length - hand.length - prizes);

  const lands = (cards) => cards.filter(c => cardGroup(game, c) === 'Land').length;
  const inHand = lands(start);
  const usual = start.length === HAND && inHand === usualLands(library.length, lands(library));

  return (
    <DeckDialog title={t('deck.openingHand')} onClose={onClose} wide
      foot={(
        <>
          <span className="deck-left">{t('deck.cardsLeft', { count: left })}</span>
          <button type="button" className="btn btn-secondary" onClick={() => setState(deal(shuffled(), 0))}>{t('deck.shuffleAgain')}</button>
          <button type="button" className="btn btn-secondary" disabled={size <= 1} onClick={() => setState(deal(shuffled(), mulligans + 1))}>{t('deck.newHandOf', { count: Math.max(1, size - 1) })}</button>
          <button type="button" className="btn btn-primary" disabled={!left} onClick={() => setState(s => ({ ...s, drawn: s.drawn + 1 }))}>{t('deck.drawOne')}</button>
        </>
      )}>
      {game === 'mtg' && start.length > 0 && (
        <p className="home-note">
          {t('deck.landsSpells', { lands: inHand, spells: start.length - inHand })}
          {usual && ` · ${t('deck.commonSplit')}`}
        </p>
      )}
      <ul className="deck-hand">
        {hand.map((card, i) => (
          // A drawn card stays where it is, so its place names it.
          <li key={`${card.id}-${i}`}>
            <button type="button" onClick={() => onPreview(card)} aria-label={displayName(card)}><CardImage card={card} alt="" /></button>
          </li>
        ))}
      </ul>
      {prizes > 0 && <p className="home-note">{t('deck.prizesAside', { count: prizes })}</p>}
    </DeckDialog>
  );
}
