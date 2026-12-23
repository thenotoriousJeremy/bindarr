// A question before something that cannot be undone. Everything else just happens, says
// so and offers Undo (utils/undo.js), so there are few of these.
//
// ask() answers a promise of true or false; components/Ask.jsx draws the question, over
// whatever is open. Held outside React state for the same reason the toast is
// (utils/toast.js): anything may ask, a helper that is no component included.
//
// { title, text?, yes, no?, name?, safe? }: `yes` is what the button that does it says,
// `no` the one that leaves things as they are (Cancel). With `name`, it has to be typed
// first. `safe` for a question that loses nothing: the button is not red.

let current = null;
let nextId = 1;
const listeners = new Set();
const emit = () => listeners.forEach(fn => fn());

export function ask(question) {
  answer(false);   // one at a time: an older one still open counts as no
  return new Promise((resolve) => {
    current = { ...question, id: nextId++, resolve };
    emit();
  });
}

// The same dialog, for a line of text: a promise of what was typed, or null.
// { title, text?, label, value?, max?, yes, optional? }: `optional` lets it be left empty.
export const askText = ({ label, value = '', max, optional, ...question }) =>
  ask({ ...question, safe: true, field: { label, value, max, optional } }).then(typed => (typeof typed === 'string' ? typed : null));

export function answer(yes) {
  if (!current) return;
  const { resolve } = current;
  current = null;
  emit();
  resolve(yes);
}

export const getQuestion = () => current;

export function subscribeQuestion(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
