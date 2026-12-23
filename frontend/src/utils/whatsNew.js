// Whether this browser has opened "What's new" (components/help/WhatsNew.jsx) since it last
// had something to tell. Change NEWS when it does: the dot in the menu comes back.
const NEWS = '2026-12';
const KEY = 'bindarr_news_seen';

export const newsWaiting = () => {
  try { return localStorage.getItem(KEY) !== NEWS; } catch { return false; }
};
export const newsSeen = () => {
  try { localStorage.setItem(KEY, NEWS); } catch { /* storage blocked: it stays new */ }
};
