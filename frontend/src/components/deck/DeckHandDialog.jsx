import { useState } from 'react';
import DeckDialog from './DeckDialog';
import CardImage from '../CardImage';
import { shuffleArray } from '../../utils/shuffle';
import { openingOf } from '../../utils/openingHand';
import { usualLands } from '../../utils/deckView';
import { displayName } from '../../utils/languages';
import { useT } from '../../utils/i18n';
import { cardGroup } from './deckHelpers';

const SET_ASIDE = { prizes: 'deck.prizesAside', life: 'deck.lifeAside', security: 'deck.securityAside', shields: 'deck.shieldsAside' };

// "Draw a hand" from the shuffled deck, the way the game starts (utils/openingHand.js).
// Cards are set aside only when the deck has enough of them.
export default function DeckHandDialog({ deck, game, onClose, onPreview }) {
  const { t } = useT();
  const opening = openingOf({ game, format: deck.format, cards: deck.cards });
  const shuffled = () => shuffleArray(opening.deck.flatMap(c => Array.from({ length: c.quantity }, () => c)));
  const deal = (library, mulligans) => {
    const size = Math.max(1, opening.hand - mulligans);
    const aside = library.length >= size + opening.aside.count ? opening.aside.count : 0;
    return { library, mulligans, size, aside, drawn: 0 };
  };
  const [state, setState] = useState(() => deal(shuffled(), 0));
  const { library, mulligans, size, aside, drawn } = state;
  const start = library.slice(0, size);
  // The library is laid out as [hand][set aside][rest]; a draw comes off the rest.
  const hand = [...start, ...library.slice(size + aside, size + aside + drawn)];
  const left = Math.max(0, library.length - hand.length - aside);

  const lands = (cards) => cards.filter(c => cardGroup(game, c) === 'Land').length;
  const inHand = lands(start);
  const usual = start.length === opening.hand && inHand === usualLands(library.length, lands(library));

  return (
    <DeckDialog title={t('deck.openingHand')} onClose={onClose} wide
      foot={(
        <>
          <span className="deck-left">{t('deck.cardsLeft', { count: left })}</span>
          <button type="button" className="btn btn-secondary" onClick={() => setState(deal(shuffled(), 0))}>{t('deck.shuffleAgain')}</button>
          {opening.smaller && <button type="button" className="btn btn-secondary" disabled={size <= 1} onClick={() => setState(deal(shuffled(), mulligans + 1))}>{t('deck.newHandOf', { count: Math.max(1, size - 1) })}</button>}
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
      {aside > 0 && <p className="home-note">{t(SET_ASIDE[opening.aside.kind], { count: aside })}</p>}
    </DeckDialog>
  );
}
