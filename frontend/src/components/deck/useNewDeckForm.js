import { useState } from 'react';
import { useOneGame } from '../../utils/currentGame';
import { newDeckDefaults } from './deckHelpers';

// The new-deck form's state. DeckBuilder holds it (rather than the create dialog)
// so a half-filled form survives closing and reopening the dialog.
export function useNewDeckForm() {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newDeckName, setNewDeckName] = useState('');
  const [newDeckDesc, setNewDeckDesc] = useState('');
  const [newDeckCategory, setNewDeckCategory] = useState('Competitive');
  const [newDeckAccentColor, setNewDeckAccentColor] = useState('#eab308');
  const [newDeckImportText, setNewDeckImportText] = useState('');
  const [newDeckImportFormat, setNewDeckImportFormat] = useState('plain');
  const [showImportDecklistArea, setShowImportDecklistArea] = useState(false);

  // The app's game. In All games the dialog asks (pickNewDeckGame, null otherwise).
  const [newDeckGame, pickNewDeckGame] = useOneGame('decks');
  // A new deck's format, size and any-printing setting are the game's until chosen
  // here, and what was chosen for one game is not another's.
  const [chosen, setChosen] = useState({});
  const mine = (settings) => (settings.game === newDeckGame ? settings : { game: newDeckGame });
  const choose = (setting) => (value) => setChosen(settings => ({ ...mine(settings), [setting]: value }));
  const { format, targetSize, anyPrinting } = { ...newDeckDefaults(newDeckGame), ...mine(chosen) };

  return {
    showCreateModal, setShowCreateModal,
    newDeckName, setNewDeckName,
    newDeckDesc, setNewDeckDesc,
    newDeckGame, pickNewDeckGame,
    newDeckFormat: format, setNewDeckFormat: choose('format'),
    newDeckCategory, setNewDeckCategory,
    newDeckAccentColor, setNewDeckAccentColor,
    newDeckTargetSize: targetSize, setNewDeckTargetSize: choose('targetSize'),
    newDeckAnyPrinting: anyPrinting, setNewDeckAnyPrinting: choose('anyPrinting'),
    resetNewDeckSettings: () => setChosen({}),
    newDeckImportText, setNewDeckImportText,
    // ManaBox is an app for Magic alone.
    newDeckImportFormat: newDeckGame === 'mtg' ? newDeckImportFormat : 'plain', setNewDeckImportFormat,
    showImportDecklistArea, setShowImportDecklistArea,
  };
}
