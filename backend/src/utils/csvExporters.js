// Writing the collection as CSV (routes/importExport.js serves it): Bindarr's own
// layout, a row per copy carrying everything a copy can say, and the layouts other
// apps import, where identical copies share one line and its count.
//
// Each other app's header row is the one its own export writes (see the presets in
// csvMappers.js for where each was checked), so a file goes into the app the way
// its own would, and back into Bindarr through the same preset.
const { bareSetId } = require('./games');
const languages = require('./languages');

const yes = (value) => (Number(value) ? 'Yes' : '');
const trueFalse = (value) => (Number(value) ? 'True' : 'False');
const money = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? '' : Number(value).toFixed(2));
const day = (stamp) => (stamp ? String(stamp).slice(0, 10) : '');
const isFoil = (item) => item.printing === 'Holofoil' || item.printing === 'Reverse Holofoil';
const nameOf = (item) => item.name || item.card_name || '';
const numberOf = (item) => item.collector_number || item.number || item.card_number || '';
// Magic set codes as Scryfall writes them; card_cache keeps them bare already.
const setCodeOf = (item) => bareSetId(item.set_code || item.set_id || '');
const SCRYFALL_ID = /^mtg-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const scryfallIdOf = (cardId) => {
  const match = SCRYFALL_ID.exec(String(cardId || ''));
  return match ? match[1].toLowerCase() : '';
};
const copiesOf = (item) => item.quantity || 1;
const tradeOf = (item) => (Number(item.is_trade) ? copiesOf(item) : 0);

// Moxfield and Deckbox name the two Chinese their own way.
const LONG_LANGUAGE = { 'Chinese (Simplified)': 'Chinese', 'Chinese (Traditional)': 'Traditional Chinese' };
const longLanguage = (name) => LONG_LANGUAGE[name] || name || 'English';
// Archidekt's two-letter codes, JP and KR and its CS/CT for the Chinese included.
const ARCHIDEKT_LANGUAGE = { en: 'EN', de: 'DE', fr: 'FR', it: 'IT', pt: 'PT', ru: 'RU', ja: 'JP', ko: 'KR', 'zh-cn': 'CS', 'zh-tw': 'CT', es: 'ES' };
const archidektLanguage = (name) => ARCHIDEKT_LANGUAGE[languages.toCode(name)] || 'EN';
const manaboxLanguage = (name) => ({ 'zh-cn': 'zh_CN', 'zh-tw': 'zh_TW' }[languages.toCode(name)] || languages.toCode(name));

// Each app's grade words. ManaBox and Dragon Shield grade on Cardmarket's scale,
// which csvMappers reads one step stricter than its words; these are that reading
// turned round, so a copy goes out and comes back in the same condition.
const CONDITION_WORDS = {
  moxfield: { 'Near Mint': 'Near Mint', 'Lightly Played': 'Good (Lightly Played)', 'Moderately Played': 'Played', 'Heavily Played': 'Heavily Played', 'Damaged': 'Damaged' },
  deckbox: { 'Near Mint': 'Near Mint', 'Lightly Played': 'Good (Lightly Played)', 'Moderately Played': 'Played', 'Heavily Played': 'Heavily Played', 'Damaged': 'Poor' },
  archidekt: { 'Near Mint': 'NM', 'Lightly Played': 'LP', 'Moderately Played': 'MP', 'Heavily Played': 'HP', 'Damaged': 'D' },
  manabox: { 'Near Mint': 'near_mint', 'Lightly Played': 'good', 'Moderately Played': 'light_played', 'Heavily Played': 'played', 'Damaged': 'poor' },
  dragonshield: { 'Near Mint': 'NearMint', 'Lightly Played': 'Good', 'Moderately Played': 'LightPlayed', 'Heavily Played': 'Played', 'Damaged': 'Poor' },
};
const conditionIn = (app, item) => CONDITION_WORDS[app][item.condition] || CONDITION_WORDS[app]['Near Mint'];

// TCGplayer prints Pokémon foils as Holofoil and every other game's as Foil, and
// has no etched printing (an etched card is its own product, printed Foil). The
// export used to write everything but Holofoil as Normal, Reverse Holofoil and
// 1st Edition included.
function tcgplayerPrinting(item) {
  switch (item.printing) {
    case 'Holofoil': return item.game === 'pokemon' ? 'Holofoil' : 'Foil';
    case 'Etched': return 'Foil';
    case 'Reverse Holofoil': return 'Reverse Holofoil';
    case '1st Edition': return '1st Edition';
    default: return 'Normal';
  }
}

// Dragon Shield writes Normal, Foil and Etched for Magic; the Pokémon finishes go
// by the names csvMappers reads back.
function dragonShieldPrinting(item) {
  switch (item.printing) {
    case 'Holofoil': return item.game === 'pokemon' ? 'Holofoil' : 'Foil';
    case 'Etched': return 'Etched';
    case 'Reverse Holofoil': return 'Reverse Holofoil';
    case '1st Edition': return '1st Edition';
    default: return 'Normal';
  }
}

// The layouts, by the name the export is asked for. `row` writes one copy; a
// format with a `quantity` column writes identical copies as one line (merge,
// below), summing that column and the `trade` one, and keeping the earliest or
// latest of its date columns. `games` limits an app that holds one game to it.
const EXPORT_FORMATS = {
  // Bindarr's own, one row per copy. The columns after "Added At" came in 1.11,
  // after every older one, so a reader of the older file still finds its columns.
  internal: {
    row: (item) => ({
      'Card ID': item.card_id,
      // csvMappers has always read a Game column; this side never wrote one, so a
      // backup restored every Magic and Lorcana copy as Pokémon.
      'Game': item.game || '',
      'Name': nameOf(item),
      'Set Name': item.set_name || '',
      'Set ID': item.set_id || item.set_code || '',
      'Card Number': numberOf(item),
      'Rarity': item.rarity || 'Common',
      'Quantity': copiesOf(item),
      'Condition': item.condition || 'Near Mint',
      'Printing': item.printing || 'Normal',
      'Language': item.language || 'English',
      // Blank when nothing was recorded, which imports back as blank.
      'Purchase Price': item.purchase_price == null ? '' : item.purchase_price,
      'Market Price': item.price_trend || item.market_price || 0,
      'Location Container': item.location_name || 'Unassigned',
      'Sub-Location Page/Row': item.sub_location_1 || '',
      'Sub-Location Slot/Section': item.sub_location_2 || '',
      'Added At': item.added_at || '',
      // What the owner says this copy is worth (a slab's graded price, a typed
      // value); blank when it is the market's price.
      'Copy Value': item.market_value > 0 ? item.market_value : '',
      'Notes': item.notes || '',
      'For Trade': yes(item.is_trade),
      'Favorite': yes(item.favorite),
      'Grader': item.grader && item.grader !== 'Raw' ? item.grader : '',
      'Grade': item.grade == null ? '' : item.grade,
      'Cert Number': item.cert_number || '',
      'Signed': yes(item.signed),
      'Altered': yes(item.altered),
      'Misprint': yes(item.misprint),
      'Proxy': yes(item.proxy),
      // Semicolons, since a tag's name may hold a comma.
      'Tags': (item.tags || []).join('; '),
      // Which page or row, where the column above gives the name the owner put on it.
      'Page Number': item.compartment_idx ?? '',
    }),
  },
  // TCGplayer's collection export.
  tcgplayer: {
    quantity: 'Quantity',
    row: (item) => ({
      'Quantity': copiesOf(item),
      'Name': nameOf(item),
      'Simple Name': nameOf(item),
      'Set': item.set_name || '',
      'Card Number': numberOf(item),
      'Set Code': setCodeOf(item),
      'Printing': tcgplayerPrinting(item),
      'Condition': item.condition || 'Near Mint',
      'Language': item.language || 'English',
      'Rarity': item.rarity || '',
      'Product ID': item.tcgplayer_product_id || '',
      'SKU': '',
    }),
  },
  // Dragon Shield's export (without its "sep=," line, which only Excel reads).
  dragonshield: {
    quantity: 'Quantity',
    trade: 'Trade Quantity',
    earliest: ['Date Bought'],
    row: (item) => ({
      'Folder Name': item.location_name || 'Unsorted',
      'Quantity': copiesOf(item),
      'Trade Quantity': tradeOf(item),
      'Card Name': nameOf(item),
      'Set Code': setCodeOf(item).toUpperCase(),
      'Set Name': item.set_name || '',
      'Card Number': numberOf(item),
      'Condition': conditionIn('dragonshield', item),
      'Printing': dragonShieldPrinting(item),
      'Language': item.language || 'English',
      'Price Bought': money(item.purchase_price),
      'Date Bought': day(item.added_at),
      'LOW': '',
      'MID': '',
      'MARKET': money(item.market_price),
    }),
  },
  // ManaBox's export: foil is normal/foil/etched, flags true/false. A Magic app,
  // which finds its cards by Scryfall id.
  manabox: {
    games: ['mtg'],
    quantity: 'Quantity',
    row: (item) => ({
      'Name': nameOf(item),
      'Set code': setCodeOf(item).toUpperCase(),
      'Set name': item.set_name || '',
      'Collector number': numberOf(item),
      'Foil': item.printing === 'Etched' ? 'etched' : (isFoil(item) ? 'foil' : 'normal'),
      'Rarity': String(item.rarity || '').toLowerCase(),
      'Quantity': copiesOf(item),
      'ManaBox ID': '',
      'Scryfall ID': scryfallIdOf(item.card_id),
      'Purchase price': money(item.purchase_price),
      'Misprint': Number(item.misprint) ? 'true' : 'false',
      'Altered': Number(item.altered) ? 'true' : 'false',
      'Condition': conditionIn('manabox', item),
      'Language': manaboxLanguage(item.language),
      'Purchase price currency': '',
    }),
  },
  // Moxfield's collection export: Edition is the set code, Foil blank/foil/etched,
  // Alter and Proxy True/False. It has no signed or misprint column.
  moxfield: {
    games: ['mtg'],
    quantity: 'Count',
    trade: 'Tradelist Count',
    latest: ['Last Modified'],
    row: (item) => ({
      'Count': copiesOf(item),
      'Tradelist Count': tradeOf(item),
      'Name': nameOf(item),
      'Edition': setCodeOf(item).toLowerCase(),
      'Condition': conditionIn('moxfield', item),
      'Language': longLanguage(item.language),
      'Foil': item.printing === 'Etched' ? 'etched' : (isFoil(item) ? 'foil' : ''),
      'Tags': (item.tags || []).join(', '),
      'Last Modified': item.added_at ? `${String(item.added_at).slice(0, 19)}.000000` : '',
      'Collector Number': numberOf(item),
      'Alter': trueFalse(item.altered),
      'Proxy': trueFalse(item.proxy),
      'Purchase Price': money(item.purchase_price),
    }),
  },
  // Archidekt's collection export with its default columns: Finish is
  // Normal/Foil/Etched, conditions NM/LP/MP/HP/D. It has no tradelist column.
  archidekt: {
    games: ['mtg'],
    quantity: 'Quantity',
    earliest: ['Date Added'],
    row: (item) => ({
      'Quantity': copiesOf(item),
      'Name': nameOf(item),
      'Finish': item.printing === 'Etched' ? 'Etched' : (isFoil(item) ? 'Foil' : 'Normal'),
      'Condition': conditionIn('archidekt', item),
      'Date Added': day(item.added_at),
      'Language': archidektLanguage(item.language),
      'Purchase Price': money(item.purchase_price),
      'Tags': (item.tags || []).join(', '),
      'Edition Name': item.set_name || '',
      'Edition Code': setCodeOf(item).toLowerCase(),
      'Multiverse Id': '',
      'Scryfall ID': scryfallIdOf(item.card_id),
      'Collector Number': numberOf(item),
    }),
  },
  // Deckbox's inventory export. Edition is the set's name. Deckbox files an etched
  // card as a foil (its import refuses "etched"), keeps a proxy as a condition of
  // its own, and marks a flag with the column's own word, as its Foil column does.
  deckbox: {
    games: ['mtg'],
    quantity: 'Count',
    trade: 'Tradelist Count',
    row: (item) => ({
      'Count': copiesOf(item),
      'Tradelist Count': tradeOf(item),
      'Name': nameOf(item),
      'Edition': item.set_name || '',
      'Edition Code': setCodeOf(item).toLowerCase(),
      'Card Number': numberOf(item),
      'Condition': Number(item.proxy) ? 'Proxy' : conditionIn('deckbox', item),
      'Language': longLanguage(item.language),
      'Foil': isFoil(item) || item.printing === 'Etched' ? 'foil' : '',
      'Signed': Number(item.signed) ? 'signed' : '',
      'Artist Proof': '',
      'Altered Art': Number(item.altered) ? 'altered' : '',
      'Misprint': Number(item.misprint) ? 'misprint' : '',
      'Promo': '',
      'Textless': '',
      'Printing Id': '',
      'Printing Note': '',
      'Tags': (item.tags || []).join(','),
      'My Price': '',
    }),
  },
};

// Identical copies as one line: rows that agree on every column but the counts and
// the dates are one row, the counts summed, each date the group's earliest (when
// it came in) or latest (when it last changed). Order is each line's first copy.
function mergeCopies(rows, { quantity, trade, earliest = [], latest = [] }) {
  const counted = new Set([quantity, trade, ...earliest, ...latest].filter(Boolean));
  const lines = new Map();
  for (const row of rows) {
    const key = JSON.stringify(Object.entries(row).filter(([column]) => !counted.has(column)));
    const line = lines.get(key);
    if (!line) {
      lines.set(key, { ...row });
      continue;
    }
    line[quantity] = Number(line[quantity]) + Number(row[quantity]);
    if (trade) line[trade] = Number(line[trade]) + Number(row[trade]);
    for (const column of earliest) if (row[column] && (!line[column] || row[column] < line[column])) line[column] = row[column];
    for (const column of latest) if (row[column] && row[column] > (line[column] || '')) line[column] = row[column];
  }
  return [...lines.values()];
}

// A spreadsheet reads a cell that starts with = + - @ (or a tab or carriage
// return, which some strip first) as a formula, and a formula can fetch URLs or
// run commands when the file is opened. Location names, card names and provider
// text all reach these cells, so a text value that starts that way is written
// with a leading apostrophe, which spreadsheets show as plain text. A plain number
// ("-5") is left alone, and csvMappers removes the apostrophe again when the file
// is imported back. OWASP's CSV-injection advice.
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;

function neutralizeCell(value) {
  if (typeof value !== 'string' || !FORMULA_START.test(value) || PLAIN_NUMBER.test(value)) return value;
  return `'${value}`;
}

function generateExportCSV(collectionItems, formatType = 'internal') {
  const formatKey = (formatType || 'internal').toLowerCase();
  const format = EXPORT_FORMATS[formatKey] || EXPORT_FORMATS.internal;
  const items = format.games ? collectionItems.filter(item => format.games.includes(item.game)) : collectionItems;

  const copies = items.map(item => format.row(item));
  const mappedRows = format.quantity ? mergeCopies(copies, format) : copies;
  if (mappedRows.length === 0) return '';

  const headers = Object.keys(mappedRows[0]);
  const csvRows = [headers.join(',')];

  for (const row of mappedRows) {
    const values = headers.map(header => {
      const val = row[header] !== undefined && row[header] !== null ? row[header] : '';
      return `"${String(neutralizeCell(val)).replace(/"/g, '""')}"`;
    });
    csvRows.push(values.join(','));
  }

  return csvRows.join('\n');
}

module.exports = {
  EXPORT_FORMATS,
  generateExportCSV,
  mergeCopies,
  neutralizeCell
};
