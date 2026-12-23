import { Archive, Handshake, House, Layers, Library, NotebookPen, Package, Swords } from 'lucide-react';

// Each tab's name and icon, in one place: for the menu (App.jsx), the account menu and the
// setting that turns tabs off.
export const NAV_TAB_META = {
  dashboard: ['nav.home', House],
  collection: ['nav.cards', Layers],
  sets: ['nav.sets', Library],
  deckbuilder: ['nav.decks', Swords],
  storage: ['nav.storage', Archive],
  sealed: ['nav.sealed', Package],
  trades: ['nav.trades', Handshake],
  notes: ['nav.notes', NotebookPen],
};
