import { isWriteMethod } from './offline.js';

// Writes the other tabs have not been told about.
//
// A view that changes something is meant to call onUpdate, which bumps
// statsTrigger so the other tabs refetch when shown. Views forget: the Sealed
// tab opened a pack and Collection went on offering the old list of opened
// units until the page was reloaded. So the fetch interceptor (App.jsx) notes
// every write the server accepted, and App bumps statsTrigger on the next tab
// change if any is still unannounced. The tab that made the write is not
// refetched: it is on screen and keeps its own state.

// Writes that change nothing another tab shows: signing in or out, a scan
// match, a placement suggestion, an export, a test notification, reading copies by
// their ids. And /api/import, most of whose calls only look at a list: its page says when
// one went in. And everything about friends, which only the Friends page shows (recording a
// trade moves copies, and it calls onUpdate).
const READ_ONLY_WRITES = [
  /^\/api\/auth\//,
  /^\/api\/scan-match(\/|$)/,
  /^\/api\/collection\/lookup$/,
  /^\/api\/decks\/preview$/,
  /^\/api\/locations\/[^/]+\/recommend(-batch)?$/,
  /^\/api\/locations\/put-away$/,
  /^\/api\/export(\/|$)/,
  /^\/api\/import$/,
  /^\/api\/notifications\/channels\/[^/]+\/test$/,
  /^\/api\/friends(\/|$)/,
];

// Whether an answered request changed data another tab may be showing.
export function isDataWrite(method, url, ok = true) {
  if (!ok || !isWriteMethod(method)) return false;
  const path = String(url || '').split(/[?#]/)[0];
  if (!path.startsWith('/api/')) return false;
  return !READ_ONLY_WRITES.some(pattern => pattern.test(path));
}

let unseen = false;

export const noteWrite = () => { unseen = true; };

// True once per batch of writes: the caller announces them.
export function takeUnseenWrites() {
  const had = unseen;
  unseen = false;
  return had;
}
