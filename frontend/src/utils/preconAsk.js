// What a search elsewhere asks the ready-made decks' page (components/add/PreconPage.jsx)
// to look for. It is taken once, when that page shows.
let asked = '';
export const askPrecons = (text) => { asked = text || ''; };
export function takePrecons() {
  const text = asked;
  asked = '';
  return text;
}
