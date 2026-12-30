// The menu: which pages are tabs, and where the rest are found. Home and Cards always
// are; each of the others can be turned off in Settings, which the account remembers
// (ui_prefs.hidden_tabs). One turned off is in the account menu instead
// (components/AccountMenu.jsx), with those a phone's bar has no room for, so no page is
// ever out of reach. Pure functions, so they run under node:test.
import OPTIONAL_TABS from '../../../shared/tabs.json' with { type: 'json' };

export { OPTIONAL_TABS };
export const TABS = ['dashboard', 'collection', ...OPTIONAL_TABS];

const PHONE_BAR = 5;
// On a phone's bar that is as wide as a small tablet, such as an open foldable's.
const WIDE_BAR = 8;

// The tabs turned off, in the menu's order.
export function hiddenTabs(user) {
  const chosen = user?.ui_prefs?.hidden_tabs;
  if (Array.isArray(chosen)) return OPTIONAL_TABS.filter(tab => chosen.includes(tab));
  // Chosen in the menu up to 1.10 (nav_tabs, the tabs left on). Of the pages here it had
  // these three as tabs from the start; what it says of the others is no choice.
  if (Array.isArray(user?.nav_tabs)) return ['deckbuilder', 'storage', 'notes'].filter(tab => !user.nav_tabs.includes(tab));
  return [];
}

// { bar, rest }: the tabs on the bar, and the ones the account menu has. `shows` leaves out
// one the server does not have at all (utils/friendsStatus.js). With Friends on it comes
// first, since the app opens on it (utils/useStartPage.js). `wide` is a phone's layout with
// room for more tabs.
export function splitTabs(user, { phone = false, wide = false, shows = () => true, friends = false } = {}) {
  const hidden = hiddenTabs(user);
  const there = (friends ? ['friends', ...TABS.filter(tab => tab !== 'friends')] : TABS).filter(shows);
  const shown = there.filter(tab => !hidden.includes(tab));
  const bar = phone ? shown.slice(0, wide ? WIDE_BAR : PHONE_BAR) : shown;
  return { bar, rest: there.filter(tab => !bar.includes(tab)) };
}

// What is turned off once `tab` is turned off, or on again.
export function toggleTab(user, tab) {
  const hidden = hiddenTabs(user);
  return OPTIONAL_TABS.filter(one => (one === tab ? !hidden.includes(one) : hidden.includes(one)));
}

// Whether this load of the app counts as opening it, which is when it may go to the feed
// (utils/useStartPage.js). `type` is the browser's word for the load. A reload counts until
// this browser tab has opened there once: a tab from before Friends was on, or from before
// an update, is reloaded and not opened. After that a reload stays where one was.
export const isOpening = (type, openedBefore) => type === 'navigate' || (type === 'reload' && !openedBefore);

// The tab a page belongs to: its own, or Cards for the pages that are part of it.
const PART_OF = { scan: 'collection', numbers: 'collection', slab: 'collection', import: 'collection', precons: 'collection', packs: 'collection' };
export const tabOf = (page) => PART_OF[page] || page;
