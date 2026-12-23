import { useState } from 'react';
import { useOneGame } from '../../utils/currentGame';
import { newDeckDefaults } from './deckHelpers';

const EMPTY = { name: '', paste: false, text: '', listFormat: 'plain', want: true };

// The new-deck form's state. DeckBuilder holds it (rather than the dialog) so a
// half-filled form survives closing and reopening.
export function useNewDeckForm() {
  const [shown, setShown] = useState(false);
  const [fields, setFields] = useState(EMPTY);
  // The app's game. In All games the dialog asks (pickGame, null otherwise).
  const [game, pickGame] = useOneGame('decks');
  // A new deck's format, size and any-printing setting are the game's until chosen
  // here, and what was chosen for one game is not another's.
  const [chosen, setChosen] = useState({});
  const mine = (settings) => (settings.game === game ? settings : { game });
  const { format, targetSize, anyPrinting } = { ...newDeckDefaults(game), ...mine(chosen) };
  const field = (key) => (value) => setFields(f => ({ ...f, [key]: value }));
  const setting = (key) => (value) => setChosen(s => ({ ...mine(s), [key]: value }));

  return {
    ...fields,
    shown,
    // `paste`: open ready for a list; otherwise as it was left.
    open: (paste) => { if (paste) field('paste')(true); setShown(true); },
    close: () => setShown(false),
    reset: () => { setFields(EMPTY); setChosen({}); setShown(false); },
    game,
    pickGame,
    format,
    size: targetSize,
    anyPrinting,
    listFormat: game === 'mtg' ? fields.listFormat : 'plain',
    set: {
      name: field('name'), paste: field('paste'), text: field('text'), listFormat: field('listFormat'), want: field('want'),
      format: setting('format'), size: setting('targetSize'), anyPrinting: setting('anyPrinting'),
    },
  };
}
