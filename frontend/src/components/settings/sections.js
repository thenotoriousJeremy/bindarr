// Which sections Settings has and in what order (the links beside the page are
// drawn from the same list). How it looks and what it shows first, then by how often a
// section is needed; the rare set-up ones last.
//
// Device mode (no server) has nobody to share with, no password and no
// notifications, and holds the card data settings a server keeps under Admin.
const SERVER = ['look', 'games', 'prices', 'sharing', 'members', 'backup', 'notifications', 'password', 'keys', 'account'];
const DEVICE = ['look', 'games', 'prices', 'backup', 'scanning', 'device', 'data', 'keys'];

// In somebody else's collection: only how the app looks to oneself.
const SHARED = ['look', 'games', 'prices'];

export const sectionIds = (deviceMode, shared = false) => (deviceMode ? DEVICE : shared ? SHARED : SERVER);

export const SECTION_TITLES = {
  look: 'account.look',
  games: 'settings.games',
  prices: 'panel.prices',
  sharing: 'settings.sharingTitle',
  members: 'members.title',
  backup: 'settings.backupTitle',
  notifications: 'notify.title',
  password: 'login.password',
  keys: 'settings.keysTitle',
  account: 'account.delete',
  device: 'settings.deviceTitle',
  scanning: 'deviceScan.title',
  data: 'settings.dataSourcesTitle',
};

// What two of them were called before 2.0, for an address kept from then.
const BEFORE = { preferences: 'look', valuation: 'prices' };

// '#backup' -> 'backup', or null for a hash that names no section here.
export const sectionFromHash = (hash, ids) => {
  const named = String(hash || '').replace(/^#/, '');
  const id = BEFORE[named] || named;
  return ids.includes(id) ? id : null;
};

// The section being read: the last one whose top has passed `line` (pixels from
// the top of the window). At the end of the page the last one, which may be too
// short ever to reach the line. tops: [[id, top], ...] in page order.
export function currentSection(tops, line, atEnd) {
  if (!tops.length) return null;
  if (atEnd) return tops[tops.length - 1][0];
  let found = tops[0][0];
  for (const [id, top] of tops) if (top <= line) found = id;
  return found;
}
