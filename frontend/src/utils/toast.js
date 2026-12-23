// The app's one toast, kept outside React state so every screen reads the same
// thing: App shows it over the login screen and over the app alike, through
// components/Toast.jsx, and a test can set one before rendering
// (renderSmoke.test.js).
//
// A toast is { id, message, onAction?, actionLabel?, duration?, error?, kept? }. Whatever reaches
// showToast is turned into that shape first: 1.9.0 stored a bare string in one
// place and rendered the whole object in another, and React throws on an
// object child, which blanked the page on every logout.

let current = null;
let nextId = 1;
const listeners = new Set();

// Text for a toast from whatever a caller had to hand: a string, an Error, or
// a server's { error } / { message } body.
function textOf(value) {
  if (value == null || value === false) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    if (typeof value.message === 'string') return value.message;
    if (typeof value.error === 'string') return value.error;
  }
  return '';
}

// showToast(message) or showToast(message, { onAction, actionLabel, duration });
// an object that already looks like a toast is taken as it is. `duration` is in
// milliseconds; without one toastTime decides. `error` is for what did not work: it
// stays until it is closed. `kept` is for what waits on this device to be sent. Returns null when there is nothing to say.
export function normalizeToast(input, options) {
  const base = input && typeof input === 'object' && !(input instanceof Error) ? input : {};
  const message = textOf(input);
  if (!message) return null;
  const merged = { ...base, ...(options || {}) };
  const toast = { id: merged.id ?? null, message };
  if (typeof merged.onAction === 'function') {
    toast.onAction = merged.onAction;
    if (typeof merged.actionLabel === 'string' && merged.actionLabel) toast.actionLabel = merged.actionLabel;
  }
  if (merged.duration > 0) toast.duration = merged.duration;
  if (merged.error === true) toast.error = true;
  if (merged.kept === true) toast.kept = true;
  return toast;
}

// How long one stays, in milliseconds: time to use its button, time to read it, or (0)
// until it is closed.
export function toastTime({ duration, onAction, error }) {
  if (duration) return duration;
  if (error) return 0;
  return onAction ? 12000 : 4000;
}

function emit() {
  listeners.forEach(fn => fn());
}

export function showToast(message, options) {
  const toast = normalizeToast(message, options);
  if (!toast) return;
  // A fresh id per toast, so the same text said twice replays its animation.
  current = { ...toast, id: nextId++ };
  emit();
}

// With an id, only that toast: a timer from an earlier toast must not close the
// one that replaced it.
export function dismissToast(id) {
  if (!current || (id != null && current.id !== id)) return;
  current = null;
  emit();
}

export const getToast = () => current;

export function subscribeToast(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
