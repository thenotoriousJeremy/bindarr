// The card-list import Settings and Add Cards share: one file, read as text and
// sent to POST /api/import, first for a preview of what it would add and then,
// once the person confirms, to merge it into the collection
// (components/ImportPreviewModal.jsx).
//
// The file's extension picks the format: .txt is a decklist with printings
// ("1 Sol Ring (C21) 263", what ManaBox, Moxfield and Arena export), .json is
// Bindarr's own collection export, anything else is CSV, whose header row says
// which app wrote it (the presets in backend/src/utils/csvMappers.js).
import { ApiError } from './request.js';
import { apiErrorText } from './apiError.js';

export function importFormatFor(fileName) {
  const name = String(fileName || '').toLowerCase();
  if (name.endsWith('.json')) return 'json';
  if (name.endsWith('.txt')) return 'manabox';
  return 'csv';
}

// The same for pasted text, which has no name to go by: a collection export starts
// with a bracket, a table's first line has at least two of its separators, and
// anything else is a list of cards, one to a line.
export function formatOfText(text) {
  const [first = ''] = String(text || '').trim().split(/\r?\n/);
  if (/^[[{]/.test(first)) return 'json';
  if (/^\d+x?\s/i.test(first)) return 'manabox';
  return [',', ';', '\t'].some(mark => first.split(mark).length > 2) ? 'csv' : 'manabox';
}

export function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => resolve(event.target.result);
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsText(file);
  });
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
  'purchase_price', 'added_at', 'notes', 'tags', 'game'];

// A mapping the server will take: the columns for the set (its code or its name)
// and the card number, which name a printing, or at least the card's name, which
// is searched for. Blank choices dropped.
export function cleanMapping(draft) {
  return Object.fromEntries(MAPPING_FIELDS.filter(field => draft && draft[field]).map(field => [field, draft[field]]));
}
export const mappingComplete = (mapping) => !!(mapping && (mapping.name || (mapping.number && (mapping.set_code || mapping.set_name))));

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

// Rows an import could not take, as a CSV the person can fix and import again:
// each row as the file had it (`raw` from the preview), under the file's own
// header row when there is one, or every column the rows have between them (a
// JSON file's keys; a decklist's "line").
export function unmatchedCsv(records, headers = null) {
  const rows = (records || []).filter(raw => raw && typeof raw === 'object');
  let columns = Array.isArray(headers) && headers.length ? headers : [];
  if (!columns.length) {
    const seen = new Set();
    for (const row of rows) for (const key of Object.keys(row)) seen.add(key);
    columns = [...seen];
  }
  if (!columns.length) return '';
  return [columns.map(csvCell).join(','), ...rows.map(row => columns.map(column => csvCell(row[column])).join(','))].join('\r\n');
}

// The rows of a preview that would not be imported as things stand: those that
// matched no card, and the ambiguous ones nobody picked a card for.
export function rowsLeftOut(preview, picks = {}) {
  if (!preview) return [];
  const unpicked = (preview.ambiguous || []).filter(group => !picks[group.key]);
  return [
    ...(preview.unmatched || []).map(row => row.raw),
    ...unpicked.flatMap(group => group.raw || []),
  ].filter(Boolean);
}

// The import's request: the file, how it is read (a preset, or the person's
// columns and the game of rows naming none), and anything else (preview, choices).
export function importBody({ format, data, preset = '', mapping = null, game = '' }, extra = {}) {
  return {
    format,
    data,
    ...(preset && !mapping ? { preset } : {}),
    // A game goes with a column mapping (for rows that name none) or with a list
    // of lines, which never names one.
    ...(mapping ? { mapping, ...(game ? { game } : {}) } : (game && format === 'manabox' ? { game } : {})),
    ...extra,
  };
}

// The cards the import is to use: every card the preview found, and the one picked
// for each ambiguous row.
export function importChoices(preview, picks = {}) {
  const chosen = Object.fromEntries(Object.entries(picks).filter(([, cardId]) => cardId));
  return { ...((preview && preview.resolved) || {}), ...chosen };
}

// How many copies the confirmed import adds: the preview's, plus the rows whose
// card was picked by hand.
export function copiesToImport(preview, picks = {}) {
  if (!preview || !preview.summary) return 0;
  const picked = (preview.ambiguous || []).filter(group => picks[group.key]).reduce((n, group) => n + group.quantity, 0);
  return preview.summary.copies + picked;
}

export function importErrorText(t, err) {
  return err instanceof ApiError ? apiErrorText(t, err.body || {}, 'settings.unknownError') : (err && err.message) || '';
}
