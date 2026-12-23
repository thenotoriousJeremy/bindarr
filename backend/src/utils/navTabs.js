// The tabs of the menu up to 1.10, which a user could pin or unpin
// (users.nav_tabs). The menu since then keeps what is turned off instead
// (ui_prefs.hidden_tabs, utils/uiPrefs.js); this one stays for phone apps older
// than their server, and as what an account's first new menu is made from (the
// SPA's utils/navTabs.js).
const OPTIONAL_NAV_TABS = ['add-cards', 'sets', 'storage', 'deckbuilder', 'lists', 'notes', 'sealed', 'friends'];

// What to store for a PUT body's nav_tabs. null (or '') resets to the default
// set; an array keeps the known tabs once each, in the canonical order, so an
// older client cannot store a tab a newer server dropped. Anything else is an
// error: { error } or { value }.
function parseNavTabs(input) {
  if (input === null || input === '') return { value: null };
  if (!Array.isArray(input) || input.length > 50 || input.some(t => typeof t !== 'string')) {
    return { error: 'nav_tabs must be a list of tab names, or null' };
  }
  const wanted = new Set(input);
  return { value: JSON.stringify(OPTIONAL_NAV_TABS.filter(t => wanted.has(t))) };
}

// The stored column back out: an array, or null for "the default set".
function readNavTabs(stored) {
  if (stored == null || stored === '') return null;
  try {
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(t => OPTIONAL_NAV_TABS.includes(t)) : null;
  } catch {
    return null;
  }
}

module.exports = { OPTIONAL_NAV_TABS, parseNavTabs, readNavTabs };
