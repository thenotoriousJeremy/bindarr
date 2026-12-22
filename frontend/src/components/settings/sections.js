// Which sections Settings has and in what order (the links beside the page are
// drawn from the same list). Preferences first, then by how often a section is
// needed; the rare set-up ones and About last.
//
// Device mode (no server) has nobody to share with, no password and no
// notifications, and holds the card data settings a server keeps under Admin.
const SERVER = ['preferences', 'sharing', 'backup', 'valuation', 'notifications', 'password', 'keys', 'about'];
const DEVICE = ['preferences', 'backup', 'scanning', 'valuation', 'device', 'data', 'keys', 'about'];

export const sectionIds = (deviceMode) => (deviceMode ? DEVICE : SERVER);

export const SECTION_TITLES = {
  preferences: 'prefs.title',
  sharing: 'settings.sharingTitle',
  backup: 'settings.backupTitle',
  valuation: 'valuation.title',
  notifications: 'notify.title',
  password: 'settings.securityTitle',
  keys: 'settings.keysTitle',
  about: 'settings.aboutTitle',
  device: 'settings.deviceTitle',
  scanning: 'deviceScan.title',
  data: 'settings.dataSourcesTitle',
};

// '#backup' -> 'backup', or null for a hash that names no section here.
export const sectionFromHash = (hash, ids) => {
  const id = String(hash || '').replace(/^#/, '');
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
