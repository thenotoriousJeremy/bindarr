// The session this page works with.
//
// Kept here from the page's start and not read from localStorage at each request, which
// every open tab shares: once another tab has gone to somebody else's collection
// (utils/sharedCollection.js), this one still shows the cards of the one before, and what
// is pressed here must not change those of the other. Its session is over by then, so the
// server refuses it, and the page starts again as what the browser is signed in to now.
import { isSessionExpired } from './sessionExpiry.js';

const KEY = 'bindarr_token';
const stored = () => localStorage.getItem(KEY);

let mine = null;

export function sessionToken() {
  if (!mine) mine = stored();
  return mine;
}

// Signed in, or out (null), on this page.
export function keepSession(token) {
  mine = token;
  if (token) localStorage.setItem(KEY, token);
  else localStorage.removeItem(KEY);
}

// The next page's session. This one goes on with its own until it is gone.
export const leaveSessionFor = (token) => localStorage.setItem(KEY, token);

// Whether another tab has put another session in the place of this page's.
export const isSuperseded = () => !!sessionToken() && !!stored() && stored() !== mine;

export const startAgain = () => window.location.replace('/');

// Every answer to a signed-in request: whether the session still is what it was. Only the
// auth gate's own words count (utils/sessionExpiry.js), read off a clone.
export async function watchSession(response) {
  if (response.status === 401) {
    if (!await isSessionExpired(response)) return;
    if (isSuperseded()) startAgain();
    else window.dispatchEvent(new Event('bindarr_logout'));
  } else if (response.status === 403) {
    const body = await response.clone().json().catch(() => null);
    if (body?.code === 'collection_gone') window.dispatchEvent(new Event('bindarr_collection_gone'));
  }
}
