// What the scanner asks about, and when (components/add/useScanSession.js keeps the state).
//
// A scan that is sure of its card adds it. These wait in the list for an answer instead,
// while the next cards are scanned:
//   which   the photo fits several cards, or none of them well
//   again   the same card as in the scan right before: another copy of it, or the same one,
//           still lying there?
//   failed  a card that could not be added
// The same thing scanned once more counts its question up. It is not asked a second time.
//
// Pure. The state is { questions, last, next }: `last` is what the scan before came to,
// { card } or { question }, by id. Each question has an `id` and `times`, how many scans it
// stands for.
export const START = { questions: [], last: null, next: 1 };

const ask = (s, question) => ({ ...s, next: s.next + 1, questions: [{ id: s.next, times: 1, ...question }, ...s.questions] });
const countUp = (s, id, by) => ({ ...s, questions: s.questions.map(q => (q.id === id ? { ...q, times: q.times + by } : q)) });

function askAgain(s, { card, copy }, times) {
  const open = s.questions.find(q => q.kind === 'again' && q.card.id === card.id);
  return open ? [countUp(s, open.id, times), open.id] : [ask(s, { kind: 'again', card, copy, times }), s.next];
}

// A scan that is sure: [the state after it, the question it led to], or null in place of the
// question where the card is to be added.
export function sureScan(s, card, copy) {
  if (s.last?.card === card.id) return askAgain(s, { card, copy }, 1);
  return [{ ...s, last: { card: card.id } }, null];
}

// A scan that is not, with the question's { cards, … }, the likeliest card first.
export function unsureScan(s, question) {
  const before = s.questions.find(q => q.id === s.last?.question);
  if (before && before.cards[0].id === question.cards[0].id) return [countUp(s, before.id, 1), before.id];
  return [{ ...ask(s, { kind: 'which', ...question }), last: { question: s.next } }, s.next];
}

// A question answered with `card`, or with null: none of them, or nothing more to add. One
// answer to "which" adds one copy; where the question stood for more scans, whether they
// were more copies is asked next: [the state, that question or null].
export function answered(s, id, card, copy) {
  const question = s.questions.find(q => q.id === id);
  if (!question) return [s, null];
  const rest = { ...s, questions: s.questions.filter(q => q.id !== id) };
  if (s.last?.question === id) rest.last = card ? { card: card.id } : null;
  return question.kind === 'which' && card && question.times > 1 ? askAgain(rest, { card, copy }, question.times - 1) : [rest, null];
}

// A card that could not be added. Scanned again it is tried again, so it was not the last.
export function failedAdd(s, { card, copy, text, times }) {
  return { ...ask(s, { kind: 'failed', card, copy, text, times }), last: s.last?.card === card.id ? null : s.last };
}

// A card that was looked up by hand for what lies in front of the camera: a scan of it
// that comes after all is another copy only if the user says so.
export const lookedUp = (s, card) => ({ ...s, last: { card: card.id } });

// The card just added was the wrong one, and `card` is the right one.
export const swapped = (s, wrong, card) => (s.last?.card === wrong.id ? { ...s, last: { card: card.id } } : s);
