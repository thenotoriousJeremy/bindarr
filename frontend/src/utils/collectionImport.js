// A list of cards someone brings in (components/add/ImportPage.jsx): a file another app
// wrote, or pasted text. It is read as text here and sent to POST /api/import, first for a
// preview, which writes nothing, and then again with what was decided about it. What the
// preview says and the answers given on the page are put together at the end of this file.
//
// The file's extension picks the format: .txt is a decklist with printings
// ("1 Sol Ring (C21) 263", what ManaBox, Moxfield and Arena export), .json is
// Bindarr's own collection export, anything else is CSV, whose header row says
// which app wrote it (the presets in backend/src/utils/csvMappers.js).

// Pasted text has no name to go by: a collection export starts with a bracket, a table's
// first line has at least two of its separators, and anything else is a list of cards, one
// to a line.
const firstLine = (text) => String(text || '').trim().split(/\r?\n/, 1)[0];
const columnsIn = (line, marks) => marks.some(mark => line.split(mark).length > 2);
export function formatOfText(text) {
  const first = firstLine(text);
  if (/^[[{]/.test(first)) return 'json';
  if (/^\d+x?\s/i.test(first)) return 'manabox';
  return columnsIn(first, [',', ';', '\t']) ? 'csv' : 'manabox';
}

export function importFormatFor(fileName, text = '') {
  const name = String(fileName || '').toLowerCase();
  if (name.endsWith('.json')) return 'json';
  // A spreadsheet saved as "text" has tabs between its columns.
  if (name.endsWith('.txt')) return columnsIn(firstLine(text), ['\t']) ? 'csv' : 'manabox';
  return 'csv';
}

// A file's text. Excel writes CSV in the computer's old encoding, and "Unicode text" as
// UTF-16. A spreadsheet itself, a picture or a PDF is none: `notText` on the error.
export async function readFileText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mark = bytes[0] << 8 | bytes[1];
  if (mark === 0xFFFE) return new TextDecoder('utf-16le').decode(bytes);
  if (mark === 0xFEFF) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.includes(0)) throw Object.assign(new Error('not a text file'), { notText: true });
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// The apps whose CSV exports an import knows, by the server's preset ids. The
// names are the apps' own, the same in every language. TCG Collector's export
// could not be checked, so it is never detected, only picked by hand.
export const IMPORT_APPS = [
  { id: 'moxfield', name: 'Moxfield' },
  { id: 'archidekt', name: 'Archidekt' },
  { id: 'deckbox', name: 'Deckbox' },
  { id: 'manabox', name: 'ManaBox' },
  { id: 'cardsphere', name: 'CardSphere' },
  { id: 'deckstats', name: 'DeckStats' },
  { id: 'tappedout', name: 'TappedOut' },
  { id: 'dragonshield', name: 'Dragon Shield' },
  { id: 'tcgplayer', name: 'TCGplayer' },
  { id: 'dreamborn', name: 'Dreamborn.ink' },
  { id: 'tcgcollector', name: 'TCG Collector' },
  { id: 'bindarr', name: 'Bindarr' },
];
export const appName = (id) => (IMPORT_APPS.find(app => app.id === id) || {}).name || null;

// The layouts an export can be written in for another app (GET /api/export
// ?ecosystem=). A Magic app's file holds the Magic copies only.
export const EXPORT_APPS = [
  { id: 'moxfield', name: 'Moxfield', magicOnly: true },
  { id: 'archidekt', name: 'Archidekt', magicOnly: true },
  { id: 'deckbox', name: 'Deckbox', magicOnly: true },
  { id: 'manabox', name: 'ManaBox', magicOnly: true },
  { id: 'tcgplayer', name: 'TCGplayer' },
  { id: 'dragonshield', name: 'Dragon Shield' },
];

// What a column can be pointed at when a file's header row is one no app is known
// by, in the order the mapping screen lists them (the server's MAPPABLE_FIELDS).
export const MAPPING_FIELDS = ['name', 'set_code', 'set_name', 'number', 'quantity', 'condition', 'finish', 'language',
  'purchase_price', 'added_at', 'place', 'notes', 'tags', 'game'];

// A mapping the server will take: the columns for the set (its code or its name)
// and the card number, which name a printing, or at least the card's name, which
// is searched for. Blank choices dropped.
export function cleanMapping(draft) {
  return Object.fromEntries(MAPPING_FIELDS.filter(field => draft && draft[field]).map(field => [field, draft[field]]));
}
export const mappingComplete = (mapping) => !!(mapping && (mapping.name || (mapping.number && (mapping.set_code || mapping.set_name))));

// The request: the list, how it is read (one app's `preset`, or the person's own columns as
// `mapping`; neither: as its header row says) and the `game` of rows that name none, with
// whatever else is asked for.
export function importBody({ format, data, preset = '', mapping = null, game = '' }, extra = {}) {
  return { format, data, ...(mapping ? { mapping } : preset ? { preset } : {}), ...(game ? { game } : {}), ...extra };
}

// ---------------------------------------------------------------- a preview, and the answers to it
//
// A preview's `asks` are the lines that name no one card for certain, each with what is
// `off` about it, the `candidates` it could mean and, where there is a usual one, the card
// `taken` for it. An answer is the card for a line (by the line's `key`), or null for a
// line that is to stay out.

export const guessesFor = (ask) => ask.candidates.map(c => ({ ...c, id: c.card_id, game: ask.game }));

// What a line stands for now: its card, or the one it could be; `sure` once that is
// settled, `out` where it is to stay out.
export function standing(ask, answer) {
  if (answer) return { card: answer, sure: true, out: false };
  const guesses = guessesFor(ask);
  const taken = guesses.find(card => card.id === ask.taken);
  return { card: taken || guesses[0] || null, sure: !!taken && answer === undefined, out: answer === null };
}

// How it adds up: copies `found`, `here` from an earlier import and `wanted` (they go on
// the Wishlist), and lines still to `look` at.
export function tally({ summary, asks }, answers = {}) {
  const sum = { found: summary.copies - summary.here, here: summary.here, wanted: summary.wishlist, look: 0 };
  for (const { key, quantity, taken, here, wishlist } of asks) {
    const answer = answers[key];
    const pile = wishlist ? 'wanted' : 'found';
    if (answer === undefined) { if (!taken) sum.look++; continue; }
    // No longer the card that was taken for it, which is the one counted so far.
    if (taken && answer?.id !== taken) { sum[pile] -= quantity - here; sum.here -= here; }
    if (answer && answer.id !== taken) sum[pile] += quantity;
  }
  return sum;
}

// Every card in the list, found or not.
export const cardsIn = ({ summary, asks }) => summary.copies + summary.wishlist + summary.cert_conflicts
  + asks.reduce((n, ask) => n + (ask.taken ? 0 : ask.quantity), 0);

// The card for each line, as the import takes them.
export function importChoices({ resolved, asks }, answers = {}) {
  const choices = { ...resolved };
  for (const { key } of asks) {
    if (answers[key]) choices[key] = answers[key].id;
    else if (answers[key] === null) delete choices[key];
  }
  return choices;
}

// A line as the list has it, without its count: "Serra Angel (FDN) 742".
export function lineOf({ name, set, set_name: setName, number }) {
  const from = set || setName;
  return [name, from && `(${from})`, number].filter(Boolean).join(' ');
}

export const gamesOf = ({ summary, matched, asks }) => [...new Set([
  ...Object.keys(summary.games), ...matched.map(row => row.game), ...asks.map(ask => ask.game),
])].filter(Boolean);

// Whether nothing in the list says which game it is of, so that it was read as the app's.
export const namesNoGame = ({ kind, preset, columns }) => kind === 'text'
  || (kind === 'csv' && !columns?.game && ['generic', 'mapped', 'tcgplayer'].includes(preset));

// Whether so little of it is known that it is probably of another game.
export function looksForeign({ matched_total: rows, asks }) {
  const lost = asks.filter(ask => !ask.taken && !ask.candidates.length && ask.off !== 'failed').length;
  const known = rows + asks.filter(ask => !ask.taken && ask.candidates.length).length;
  return lost > 2 * known;
}

// ---------------------------------------------------------------- what stays out

// A spreadsheet reads a cell starting with = + - @ as a formula; such text gets an
// apostrophe, as the server's exports do (csvExporters neutralizeCell), which the
// import strips again.
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;
function csvCell(value) {
  let text = value == null ? '' : (typeof value === 'object' ? JSON.stringify(value) : String(value));
  if (FORMULA_START.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export const leftOut = ({ asks }, answers = {}) => asks.filter(ask => {
  const answer = answers[ask.key];
  return answer === null || (answer === undefined && !ask.taken);
});

// Those lines as a file to correct and bring in again, { name, text, type }: the lines of a
// list as they were, or the file's own rows under its own header row (every column the rows
// have between them where it has none, as in JSON).
export function leftOutFile({ kind, headers, asks }, answers, fileName) {
  const rows = leftOut({ asks }, answers).flatMap(ask => ask.raw).filter(Boolean);
  const base = `${String(fileName || 'cards').replace(/\.[^.]+$/, '')}_not_imported`;
  if (kind === 'text') return { name: `${base}.txt`, text: rows.map(row => row.line).join('\r\n'), type: 'text/plain' };
  const columns = headers?.length ? headers : [...new Set(rows.flatMap(Object.keys))];
  const line = (cells) => cells.map(csvCell).join(',');
  return { name: `${base}.csv`, text: [line(columns), ...rows.map(row => line(columns.map(column => row[column])))].join('\r\n'), type: 'text/csv' };
}
