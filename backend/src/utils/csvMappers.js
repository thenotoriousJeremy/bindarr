// Reading other apps' card lists: a CSV file's text into rows, the app that wrote
// it (by its header row), and each row into an import item in Bindarr's own
// vocabulary. utils/importPipeline.js finds the card each item is and previews or
// writes it; routes/importExport.js is the HTTP side.
const languages = require('./languages');
const games = require('./games');
const { readDecklist } = require('../../../shared/decklist.mjs');

const CONDITION_MAP = {
  'near mint': 'Near Mint', 'nm': 'Near Mint', 'near_mint': 'Near Mint',
  'lightly played': 'Lightly Played', 'lp': 'Lightly Played', 'lightly_played': 'Lightly Played',
  'moderately played': 'Moderately Played', 'mp': 'Moderately Played',
  'heavily played': 'Heavily Played', 'hp': 'Heavily Played',
  'damaged': 'Damaged', 'dmg': 'Damaged', 'poor': 'Damaged',
  // Cardmarket's grades, which ManaBox ("light_played") and Dragon Shield
  // ("LightPlayed") write. That scale runs a step stricter than TCGplayer's, so a
  // grade lands one below its namesake, as the DragonShield-to-Moxfield converter
  // maps them. Near Mint is the best grade a copy can have here.
  'mint': 'Near Mint', 'excellent': 'Near Mint', 'good': 'Lightly Played',
  'light played': 'Moderately Played', 'played': 'Heavily Played',
  // The same scale's two-letter codes, on the same footing.
  'mt': 'Near Mint', 'ex': 'Near Mint', 'gd': 'Lightly Played', 'pl': 'Heavily Played', 'po': 'Damaged',
  // Short forms other apps write: Archidekt's D, the DM of Dragon Shield's
  // Moxfield-style export, CardSphere's SP (slightly played).
  'd': 'Damaged', 'dm': 'Damaged', 'sp': 'Lightly Played', 'slightly played': 'Lightly Played',
  // Moxfield's and Deckbox's name for Lightly Played. Without it the "good" above
  // matched and the rest of the cell, read as a finish, sank it to Near Mint.
  'good (lightly played)': 'Lightly Played',
};

// Header text varies by exporter and by export version ("Card number",
// "Collector number", "Collector Number", "card_number"), and so do values
// ("NearMint", "near_mint", "Near Mint"). Both are compared case-, space- and
// punctuation-blind, accents dropped so "Pokémon" reads as "pokemon". A UTF-8 BOM
// on the first header disappears the same way.
const squash = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]/g, '');

// Longest first, so "lightlyplayed" is not read as "lp" plus leftovers.
const CONDITIONS = Object.entries(CONDITION_MAP)
  .map(([text, condition]) => [squash(text), condition])
  .sort((a, b) => b[0].length - a[0].length);

// TCGplayer's scale, which Moxfield and Deckbox grade on: their "Played" is one
// step below Lightly Played, where Cardmarket's (above) is two.
const TCGPLAYER_SCALE = { played: 'Moderately Played' };

// A finish cell, in collection.printing's vocabulary, or null when unreadable.
// The column has a CHECK constraint, so the raw "Foil" TCGplayer and Dragon
// Shield write used to fail the whole import. Magic and Lorcana keep their foil
// under 'Holofoil' (see cardOptions.getPrintings). Magic's etched foil is a finish
// of its own; a game without one files it as its foil (importPipeline fitPrinting).
function printingFrom(value) {
  if (value === true) return 'Holofoil';
  const v = squash(value);
  // CardSphere's N, and TappedOut's "-" (which squashes to nothing).
  if (['', 'normal', 'nonfoil', 'regular', 'false', '0', 'no', 'n', 'none', 'unlimited'].includes(v)) return 'Normal';
  // "Reverse Holofoil", and the Poké Ball and Master Ball reverses Pokémon apps name.
  if (v.includes('reverse')) return 'Reverse Holofoil';
  if (v.startsWith('1stedition') || v.startsWith('firstedition') || v === '1st') return '1st Edition';
  if (v === 'promo') return 'Promo';
  if (v.includes('etched')) return 'Etched';
  // CardSphere's F and DeckStats' 1 are foils, as are "Holo" and "Unlimited Holofoil".
  if (['true', '1', 'yes', 'y', 'f', 'holo', 'premium'].includes(v) || v.endsWith('foil') || v.includes('holo')) return 'Holofoil';
  return null;
}

// TCGplayer's seller export puts the finish in the condition cell ("Near Mint
// Foil", "Lightly Played Reverse Holofoil"), so whatever follows the grade is
// read as a printing. Anything unrecognised is Near Mint, as it always was.
// `scale` replaces a grade for an app whose words mean another one.
function conditionFrom(value, scale = null) {
  const v = squash(value);
  if (scale && scale[v]) return { condition: scale[v], printing: null };
  const hit = CONDITIONS.find(([text]) => v.startsWith(text));
  const rest = hit ? v.slice(hit[0].length) : '';
  const printing = rest ? printingFrom(rest) : null;
  if (!hit || (rest && !printing)) return { condition: 'Near Mint', printing: null };
  return { condition: hit[1], printing };
}

// The game a Game or Product Line cell names: any game Bindarr knows, by its
// value or its name ("Magic: The Gathering", "Pokémon", "Disney Lorcana",
// "Yu-Gi-Oh!"). A short name only counts whole, so "fab" is not found in a word.
const EXTRA_GAME_NAMES = { mtg: ['magic'], pokemon: ['ptcg'] };
const GAME_NAMES = games.GAMES.map(g => [g.value, [squash(g.value), squash(g.label), ...(EXTRA_GAME_NAMES[g.value] || [])].filter(Boolean)]);
function gameFrom(value) {
  const v = squash(value);
  if (!v) return null;
  for (const [game, names] of GAME_NAMES) {
    if (names.some(n => v === n || (n.length >= 5 && v.includes(n)))) return game;
  }
  return null;
}

// Languages as other apps spell them: Archidekt's JP and KR, ManaBox's zh_CN,
// Moxfield's and Deckbox's bare "Chinese" (Simplified) and "Traditional Chinese",
// and a few languages' names for themselves. languages.toName reads the rest
// (codes, English names, the providers' own codes) and falls back to English.
const LANGUAGE_ALIASES = {
  jp: 'ja', kr: 'ko',
  cn: 'zh-cn', zh: 'zh-cn', zhs: 'zh-cn', zhcn: 'zh-cn', zhhans: 'zh-cn', chinese: 'zh-cn', simplifiedchinese: 'zh-cn', chinesesimplified: 'zh-cn',
  tw: 'zh-tw', zht: 'zh-tw', zhtw: 'zh-tw', zhhant: 'zh-tw', traditionalchinese: 'zh-tw', chinesetraditional: 'zh-tw',
  ptbr: 'pt', brazilianportuguese: 'pt', portuguesebrazil: 'pt',
  espanol: 'es', deutsch: 'de', francais: 'fr', italiano: 'it', portugues: 'pt',
};
// Archidekt's codes for the two Chinese: anywhere else CS would read as Czech.
const ARCHIDEKT_LANGUAGES = { cs: 'zh-cn', ct: 'zh-tw' };
function languageFrom(value, extra = null) {
  const v = squash(value);
  if (!v) return languages.DEFAULT.name;
  const code = (extra && extra[v]) || LANGUAGE_ALIASES[v];
  return languages.toName(code || String(value).trim());
}

// A yes/no cell: True/False, 1/0, Yes/No, Y/N, or the column's own word ("signed",
// "altered") as Deckbox writes it. Blank and TappedOut's "-" are no.
const NO = new Set(['', 'false', '0', 'no', 'n', 'none', 'off', 'normal']);
const flagFrom = (value) => value !== undefined && !NO.has(squash(value));

// A Tags cell as a list of names. Apps separate tags with commas; Bindarr's own
// export with semicolons, since a tag's name may hold a comma, and a cell holding
// a semicolon is split on those. Names are cut to the 40 characters a tag may have
// (routes/tags.js) rather than refused, and the same name twice is one tag.
const TAG_NAME_MAX = 40;
const TAGS_PER_COPY = 50;
function tagsFrom(value, { separator = null } = {}) {
  let parts;
  if (Array.isArray(value)) parts = value;
  else {
    const text = String(value ?? '').trim();
    if (!text) return [];
    parts = text.split(separator || (text.includes(';') ? ';' : ','));
  }
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    // A JSON file made from GET /collection lists tags as { id, name }.
    const text = part && typeof part === 'object' ? part.name : part;
    const name = String(text ?? '').trim().replace(/\s+/g, ' ').slice(0, TAG_NAME_MAX).trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out.slice(0, TAGS_PER_COPY);
}

// Columns only Magic tools write: a file that has one is a Magic file, whichever
// app made it. Scryfall is Magic-only; "Tradelist Count" is Moxfield's and
// Deckbox's; "Trade Quantity" is Dragon Shield's.
const MTG_ONLY_COLUMNS = ['scryfallid', 'manaboxid', 'oracleid', 'tradelistcount', 'tradequantity'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// How many copies a row says. Absent or blank means one: a file without a
// quantity column lists a copy per row. A stated number is kept as stated, zero
// included, and an unreadable one is NaN. The route skips both rather than
// inventing a copy; `parseInt(x, 10) || 1` used to turn "0" into one.
function parseQuantity(raw) {
  if (raw == null || String(raw).trim() === '') return 1;
  return parseInt(String(raw).trim(), 10);
}

// "$1.50", "1,50", "" -> a number. Whichever of comma and dot comes last is the
// decimal mark, so a European "1,50" is not read as 150.
function parsePrice(raw) {
  let s = String(raw ?? '').replace(/[^0-9.,-]/g, '');
  s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

// Look a column up by any of its spellings: the first non-blank one wins.
//
// A leading apostrophe before = + - @ is what csvExporters adds so a spreadsheet
// shows such a value as text ("+2 Mace" is a card); it is not part of the value,
// so a Bindarr export imports back as it was.
function columns(row) {
  const byKey = new Map();
  for (const [header, value] of Object.entries(row || {})) {
    const key = squash(header);
    if (key && !byKey.has(key)) byKey.set(key, value);
  }
  return (...names) => {
    for (const name of names) {
      const value = byKey.get(name);
      if (value != null && String(value).trim() !== '') return String(value).trim().replace(/^'(?=[=+\-@\t\r])/, '');
    }
    return undefined;
  };
}

// Where each field of an item is read from, by the column's squashed name, first
// filled one first. A preset (below) replaces a field's list where its app means
// something else by a common name.
const FIELD_COLUMNS = {
  // TCGplayer's "Name" carries the variant ("Pikachu ex - 063/198"); its
  // "Simple Name" is the card's.
  name: ['simplename', 'name', 'cardname', 'productname', 'card'],
  set_code: ['setcode', 'setid', 'editioncode', 'expansioncode', 'set', 'edition'],
  set_name: ['setname', 'editionname', 'expansionname', 'expansion'],
  number: ['collectornumber', 'cardnumber', 'number', 'cardno', 'collectorno', 'cn'],
  quantity: ['quantity', 'qty', 'count', 'amount'],
  // How many of the row's copies are up for trade (Moxfield, Deckbox, Dragon Shield).
  trade_quantity: ['tradelistcount', 'tradequantity', 'tradecount'],
  condition: ['condition'],
  finish: ['printing', 'finish', 'foil', 'isfoil', 'premium', 'variant', 'variation'],
  language: ['language', 'lang'],
  purchase_price: ['purchaseprice', 'pricebought', 'pricepaid', 'boughtfor'],
  // Bindarr's export writes "Added At" (UTC, the column's own form); Dragon
  // Shield's "Date Bought" is when the copy came in, which is the nearest thing.
  added_at: ['addedat', 'dateadded', 'added', 'datebought'],
  notes: ['notes', 'note', 'comment', 'comments'],
  tags: ['tags', 'tag', 'labels'],
  game: ['game', 'productline'],
  card_id: ['cardid'],
  scryfall_id: ['scryfallid', 'scryfalluuid'],
  // Bindarr's own column for the list a copy was on, which a wishlist row says.
  list_type: ['listtype'],
  is_trade: ['fortrade', 'istrade'],
  favorite: ['favorite', 'favourite', 'isfavorite'],
  signed: ['signed', 'issigned'],
  altered: ['altered', 'alter', 'alteredart', 'isaltered'],
  misprint: ['misprint', 'ismisprint'],
  proxy: ['proxy', 'isproxy'],
  grader: ['grader', 'gradingcompany'],
  grade: ['grade'],
  cert_number: ['certnumber', 'cert', 'certificationnumber', 'certno'],
  // Only Bindarr's own: what the owner says a copy is worth. Other apps' "market
  // value" columns are the market's price, which no copy should be pinned to.
  market_value: ['copyvalue'],
};

// Dreamborn numbers its sets 001 to 013; Lorcast knows them as 1 to 13.
const unpadNumber = (value) => (value != null && /^0+\d+$/.test(String(value).trim()) ? String(Number(value)) : value);

// The apps whose CSV exports are known by their header row. `detect` lists sets
// of columns; a file holding every column of one set is that app's. `game` is the
// one game a single-game app's rows are, `defaultGame` a guess for an app that
// sells every game (a game the request names comes first), `conditions` a grading
// scale of its own, `languages` its language codes, `columns` the fields it spells
// its own way.
//
// Checked against real exports, as round-tripped through each site in 2025 and
// 2026 by StepKie/MtgCsvHelper and others (the notes say where only a converter
// or a secondhand description was found):
const PRESETS = {
  // Anything else: every spelling above, Pokémon unless the file says otherwise.
  generic: {},
  // Bindarr's own CSV export (csvExporters internal). A blank price stays blank on
  // the way back in, and tags are separated by semicolons.
  bindarr: { detect: [['cardid', 'setid', 'cardnumber']], tagSeparator: ';', ownFormat: true },
  // Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,
  // Purchase price,Misprint,Altered,Condition,Language,Purchase price currency
  manabox: { game: 'mtg', detect: [['manaboxid'], ['scryfallid', 'purchasepricecurrency']] },
  // "Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags",
  // "Last Modified","Collector Number","Alter","Proxy","Purchase Price". Edition is
  // the set code, Foil blank/foil/etched, grades TCGplayer's in words.
  moxfield: {
    game: 'mtg', conditions: TCGPLAYER_SCALE,
    detect: [['count', 'tradelistcount', 'edition', 'collectornumber', 'alter', 'proxy'], ['count', 'tradelistcount', 'edition', 'lastmodified']],
  },
  // Quantity,Name,Finish,Condition,Date Added,Language,Purchase Price,Tags,Edition Name,
  // Edition Code,Multiverse Id,Scryfall ID,Collector Number (columns are the user's
  // choice). Finish Normal/Foil/Etched, grades NM/LP/MP/HP/D, languages EN JP KR CS CT.
  archidekt: { game: 'mtg', languages: ARCHIDEKT_LANGUAGES, detect: [['finish', 'editionname', 'editioncode']] },
  // Count,Tradelist Count,Name,Edition,Edition Code,Card Number,Condition,Language,Foil,
  // Signed,Artist Proof,Altered Art,Misprint,Promo,Textless,Printing Id,Printing Note,
  // Tags,My Price (older exports lack Edition Code). Edition is the set's NAME;
  // "Proxy" is one of its conditions. My Price is an asking price, not what was paid.
  deckbox: {
    game: 'mtg', conditions: TCGPLAYER_SCALE,
    detect: [['count', 'tradelistcount', 'edition', 'cardnumber'], ['alteredart', 'artistproof']],
    columns: { set_code: ['editioncode'], set_name: ['edition'] },
  },
  // A haves list: Tradelist Count,Name,Edition,Condition,Language,Foil,Rarity,Index Price,
  // Color,Color Identity,Cardsphere ID,Scryfall ID,Scryfall Set Code,Collector Number.
  // Every copy on it is for trade, and Tradelist Count is how many there are.
  cardsphere: {
    game: 'mtg', allForTrade: true,
    detect: [['cardsphereid'], ['tradelistcount', 'scryfallsetcode']],
    columns: { quantity: ['tradelistcount', 'quantity', 'count'], set_code: ['scryfallsetcode'], set_name: ['edition'] },
  },
  // amount,card_name,is_foil,is_pinned,is_signed,set_id,set_code,collector_number,
  // language,condition,comment,added. Its condition words were blank in every sample
  // found, so they are read like any other.
  deckstats: { game: 'mtg', detect: [['amount', 'cardname', 'isfoil']] },
  // Qty,Name,Set,Set Number,Foil,Alter,Signed,Condition,Languange (sic), from one
  // trimmed export; Set Number is the collector number.
  tappedout: {
    game: 'mtg',
    detect: [['qty', 'setnumber', 'alter', 'signed'], ['qty', 'languange']],
    columns: { number: ['setnumber', 'collectornumber', 'cardnumber'], language: ['language', 'languange', 'lang'] },
  },
  // Folder Name,Quantity,Trade Quantity,Card Name,Set Code,Set Name,Card Number,
  // Condition,Printing,Language,Price Bought,Date Bought,LOW,MID,MARKET
  dragonshield: { game: 'mtg', detect: [['foldername', 'tradequantity', 'cardname']] },
  // Quantity,Name,Simple Name,Set,Card Number,Set Code,Printing,Condition,Language,
  // Rarity,Product ID,SKU. TCGplayer sells every game and names none of them.
  tcgplayer: { defaultGame: 'pokemon', detect: [['simplename', 'productid'], ['productline', 'productname']] },
  // Dreamborn.ink (Lorcana): Set Number,Card Number,Variant,Count,Name,Color,Rarity, a
  // row per card and finish with Count 0 for cards not owned. From a developer's
  // description of the real export, not a file seen here.
  dreamborn: {
    game: 'lorcana', setCode: unpadNumber,
    detect: [['setnumber', 'cardnumber', 'variant', 'count']],
    columns: { set_code: ['setnumber', 'setcode', 'set'] },
  },
  // TCG Collector (Pokémon). No real export could be checked, so it is never
  // detected: picked by hand, its columns are read by their usual names.
  tcgcollector: { game: 'pokemon' },
};
for (const [id, preset] of Object.entries(PRESETS)) preset.id = id;

// The preset whose columns a file's header row holds, or null.
function detectPreset(headers) {
  const have = new Set((headers || []).map(squash));
  for (const preset of Object.values(PRESETS)) {
    if ((preset.detect || []).some(set => set.every(column => have.has(column)))) return preset;
  }
  return null;
}

const presetById = (id) => (id && Object.prototype.hasOwnProperty.call(PRESETS, id) ? PRESETS[id] : null);

// One CSV row -> an import item. `preset` says where to read each field, `game` is
// a game the request names for rows that say none, `mtgFile` that a column only
// Magic tools write is in the file.
function mapRow(row, { preset = PRESETS.generic, game = null, mtgFile = false } = {}) {
  const col = columns(row);
  const read = (field) => col(...((preset.columns && preset.columns[field]) || FIELD_COLUMNS[field]));
  // The Scryfall id is the most exact identity a row can carry: card_cache's own
  // primary key for that printing, language and variant included, where a set and
  // a number only narrow it down.
  const scryfallId = read('scryfall_id');
  const cardId = read('card_id') || (scryfallId && UUID.test(scryfallId) ? `mtg-${scryfallId.toLowerCase()}` : undefined);
  const finish = read('finish');
  const rawCondition = read('condition');
  const graded = conditionFrom(rawCondition, preset.conditions);
  const setCode = read('set_code');
  // With a code column beside it, TCGplayer's "Set" holds the set's name.
  let setName = read('set_name');
  if (setName === undefined && !(preset.columns && preset.columns.set_name) && col('setcode', 'setid')) setName = col('set');
  const paid = read('purchase_price');
  const value = read('market_value');
  const quantity = parseQuantity(read('quantity'));
  const trade = read('trade_quantity');
  return {
    name: read('name'),
    set_code: preset.setCode ? preset.setCode(setCode) : setCode,
    set_name: setName,
    collector_number: read('number'),
    card_id: cardId,
    quantity,
    trade_quantity: preset.allForTrade ? quantity : (trade === undefined ? 0 : parseQuantity(trade)),
    condition: graded.condition,
    printing: (finish !== undefined && printingFrom(finish)) || graded.printing || 'Normal',
    language: languageFrom(read('language'), preset.languages),
    // Blank is "not said", which an import fills with the owner's default.
    purchase_price: paid === undefined ? null : parsePrice(paid),
    game: gameFrom(read('game')) || games.gameOfId(cardId) || (mtgFile ? 'mtg' : null)
      || preset.game || game || preset.defaultGame || games.LEGACY_GAME,
    list_type: read('list_type'),
    // Kept when it reads as a date; the import stamps the copy with its own time
    // otherwise (importPipeline).
    added_at: read('added_at'),
    notes: read('notes'),
    tags: tagsFrom(read('tags'), { separator: preset.tagSeparator }),
    is_trade: preset.allForTrade || flagFrom(read('is_trade')),
    favorite: flagFrom(read('favorite')),
    signed: flagFrom(read('signed')),
    altered: flagFrom(read('altered')),
    misprint: flagFrom(read('misprint')),
    proxy: flagFrom(read('proxy')) || squash(rawCondition) === 'proxy',
    grader: read('grader'),
    grade: read('grade'),
    cert_number: read('cert_number'),
    market_value: value === undefined ? null : parsePrice(value),
  };
}

// Rows -> items, each keeping the spreadsheet row it came from (`row`) and its
// cells as the file had them (`raw`), which a preview hands back for a row that
// matched no card. A row naming no card at all is padding, not an unmatched card:
// Dragon Shield ends every export with one.
function mapRows(records, headers, preset, game) {
  const have = new Set((headers || []).map(squash));
  const mtgFile = MTG_ONLY_COLUMNS.some(column => have.has(column));
  return records
    .map(({ row, cells, raw }) => ({ ...mapRow(cells, { preset, game, mtgFile }), row, raw: raw || cells }))
    .filter(item => item.name || item.card_id || item.set_code || item.set_name || item.collector_number);
}

// Rows already split into { header: value } objects (a test, or a caller with its
// own reader). `formatType` may name a preset; anything else is read from the
// headers.
function parseThirdPartyCSV(rows, formatType = 'csv', { preset: presetId = null, game = null } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const headers = Object.keys(list[0] || {});
  const preset = presetById(presetId) || presetById(String(formatType || '').toLowerCase()) || detectPreset(headers) || PRESETS.generic;
  return mapRows(list.map((cells, i) => ({ row: i + 2, cells })), headers, preset, game);
}

// --- Reading the text of a CSV file -----------------------------------------------

// RFC 4180: fields are separated by `delimiter`, records by CRLF, LF or CR, and a
// field in double quotes may hold the delimiter, line breaks and "" for a quote.
// The line-by-line reader this replaces split a quoted note at its line break and
// kept "" as two quote marks. Unquoted text is taken as it stands, a stray quote
// included, rather than refused; every field is trimmed, as before. Returns the
// records as arrays of strings, blank lines left out.
function parseCsvRecords(text, delimiter = ',') {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  let opened = false;
  const endField = () => { record.push(field.trim()); field = ''; opened = false; };
  const endRecord = () => {
    endField();
    if (record.length > 1 || record[0] !== '') records.push(record);
    record = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && !opened && field.trim() === '') {
      quoted = true;
      opened = true;
      field = '';
    } else if (ch === delimiter) {
      endField();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
    } else {
      field += ch;
    }
  }
  if (quoted || field !== '' || record.length) endRecord();
  return records;
}

// The delimiter a header line uses: comma, semicolon (what a spreadsheet saves CSV
// with where the comma is the decimal mark) or tab, whichever it has most of
// outside quotes. A comma when it has none.
function sniffDelimiter(text) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && Object.prototype.hasOwnProperty.call(counts, ch)) counts[ch]++;
  }
  return [';', '\t'].reduce((best, d) => (counts[d] > counts[best] ? d : best), ',');
}

// Header names a file's rows can be keyed by: a blank header is "Column 3", and a
// name the row already has is "Name (2)", so no column hides another.
function uniqueHeaders(cells) {
  const seen = new Set();
  return cells.map((cell, i) => {
    const base = String(cell || '').trim() || `Column ${i + 1}`;
    let name = base;
    for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    seen.add(name.toLowerCase());
    return name;
  });
}

// A CSV file's text -> { headers, rows: [{ row, cells }] }. `row` is the line a
// spreadsheet shows the record on (the header is 1). A row with fewer cells than
// the header is padded with blanks: some exporters leave trailing ones out, and
// the old reader dropped such a row without a word.
function readCsv(text) {
  let body = String(text ?? '').replace(/^﻿/, '');
  // Excel's delimiter hint ("sep=,"), which Dragon Shield writes above its
  // header row. Read as the header, it left every column unnamed.
  const hint = body.match(/^"?sep=(.)"?[ \t]*(?:\r\n|\n|\r|$)/i);
  let delimiter;
  if (hint) {
    delimiter = hint[1];
    body = body.slice(hint[0].length);
  } else {
    delimiter = sniffDelimiter(body);
  }
  const records = parseCsvRecords(body, delimiter);
  if (records.length === 0) return { headers: [], rows: [], delimiter };
  const headers = uniqueHeaders(records[0]);
  const rows = records.slice(1).map((values, i) => ({
    row: i + 2,
    cells: Object.fromEntries(headers.map((header, j) => [header, values[j] ?? ''])),
  }));
  return { headers, rows, delimiter };
}

// --- Telling the import which column is which ---------------------------------------

// The fields a person can point at one of a file's columns, when its header row is
// one no preset knows. Each is renamed to the header the generic preset reads it by.
const MAPPED_HEADER = {
  name: 'Name', set_code: 'Set Code', set_name: 'Set Name', number: 'Collector Number', quantity: 'Quantity',
  condition: 'Condition', finish: 'Finish', language: 'Language', purchase_price: 'Purchase Price',
  added_at: 'Added At', notes: 'Notes', tags: 'Tags', game: 'Game',
};
const MAPPABLE_FIELDS = Object.keys(MAPPED_HEADER);

// Which of the file's columns `preset` would read each field from: what the
// column-mapping screen starts from, and how an import decides that it cannot tell
// which column is which.
function guessColumns(headers, preset = PRESETS.generic) {
  const byKey = new Map();
  for (const header of headers || []) {
    const key = squash(header);
    if (key && !byKey.has(key)) byKey.set(key, header);
  }
  const first = (names) => names.map(name => byKey.get(name)).find(Boolean);
  const out = {};
  for (const field of [...MAPPABLE_FIELDS, 'card_id', 'scryfall_id']) {
    const header = first((preset.columns && preset.columns[field]) || FIELD_COLUMNS[field]);
    if (header) out[field] = header;
  }
  if (!out.set_name && !(preset.columns && preset.columns.set_name) && first(['setcode', 'setid'])) {
    const set = first(['set']);
    if (set && set !== out.set_code) out.set_name = set;
  }
  return out;
}

// A file can be imported when each row can be told apart from every other card: by
// a card id, or by a set and a number. A name alone names every printing of a card.
const canIdentify = (cols) => !!(cols.card_id || cols.scryfall_id || (cols.number && (cols.set_code || cols.set_name)));

// The mapping a request sent, checked against the file's own headers:
// { value: { field: header } } or { error, code, params }.
function readMapping(raw, headers) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'mapping must name a column for each field', code: 'import_mapping_invalid' };
  }
  const value = {};
  for (const [field, header] of Object.entries(raw)) {
    if (header == null || header === '') continue;
    if (!MAPPABLE_FIELDS.includes(field)) {
      return { error: `"${field}" is not a field a column can be mapped to`, code: 'import_mapping_invalid', params: { field } };
    }
    if (typeof header !== 'string' || !headers.includes(header)) {
      return { error: `The file has no column named "${String(header).slice(0, 60)}"`, code: 'import_mapping_invalid', params: { column: String(header).slice(0, 60) } };
    }
    value[field] = header;
  }
  // The set and number name a printing; a name alone is searched for, and the
  // preview says which printing each such row gets or asks (#193).
  if (!value.name && (!value.number || !(value.set_code || value.set_name))) {
    return { error: 'Choose the column that holds the card name, or the set and the card number.', code: 'import_mapping_incomplete' };
  }
  return { value };
}

// A CSV file's text -> what an import needs to know about it:
//   { headers, preset, detected, columns, needsMapping, items, samples }
// or { error } for a mapping that does not fit the file. `preset` (an id) overrides
// the detection; `mapping` ({ field: header }) overrides every preset, reading
// only the columns it names; `game` is the game of rows that name none.
// `needsMapping` says no column tells the cards apart; the items are read anyway,
// for a caller that imports without asking (and reports every row unmatched).
function parseCsvImport(text, { preset: presetId = null, mapping = null, game = null } = {}) {
  const { headers, rows } = readCsv(text);
  const detected = detectPreset(headers);
  const samples = rows.slice(0, 3).map(r => Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [k, String(v).slice(0, 80)])));
  const base = { headers, rowCount: rows.length, detected: detected ? detected.id : null, samples };
  if (mapping) {
    const read = readMapping(mapping, headers);
    if (read.error) return { ...base, error: read };
    const records = rows.map(r => ({
      row: r.row,
      raw: r.cells,
      cells: Object.fromEntries(Object.entries(read.value).map(([field, header]) => [MAPPED_HEADER[field], r.cells[header]])),
    }));
    return {
      ...base, preset: 'mapped', columns: read.value, needsMapping: false,
      items: mapRows(records, Object.values(MAPPED_HEADER), PRESETS.generic, game),
    };
  }
  const preset = presetById(presetId) || detected || PRESETS.generic;
  const cols = guessColumns(headers, preset);
  const columnsShown = Object.fromEntries(MAPPABLE_FIELDS.filter(f => cols[f]).map(f => [f, cols[f]]));
  return {
    ...base, preset: preset.id, columns: columnsShown, needsMapping: !canIdentify(cols),
    items: mapRows(rows, headers, preset, game),
  };
}

// A row naming a card its owner wants rather than holds: one that says it was on
// the wishlist, as the collection's old wishlist rows did (in a JSON file made
// from GET /collection, or a CSV with a List Type column). Imported onto the
// default Wishlist, never as copies (utils/importPipeline.js).
const isWishlistRow = (item) => !!item && squash(item.list_type) === 'wishlist';

// One decklist line -> { quantity, name, set_code, collector_number, foil }, plus
// `etched: true` for an etched copy, or null for a line that is not a card (a
// heading, a comment, a blank).
//
// The printing forms exporters write, all of which used to leave their tokens
// stuck to the name ("Master Transmuter CON-31" matches no card):
//   2 Lightning Bolt (2X2) 117          MTG Arena, Moxfield, ManaBox, Archidekt
//   1 Sol Ring (C21) 263 *F*            with a foil (*F*) or etched (*E*) marker
//   1 Master Transmuter (PLST) CON-31   The List: a set-prefixed collector number
//   1 Blaze (POR) 118†                  Scryfall's own variant marks (†, ★)
//   4 [M10:146] Lightning Bolt          XMage, before or after the name
//   4 Pikachu ex SVI 63                 Pokémon TCG Live
// The front-end twin is frontend/src/utils/deckText.js parseDeckLine.
//
// A collector number is whatever follows the set code up to the next space, as
// long as it has a digit: "263", "12a", "CON-31", "339★". The † and ★ stay on
// it, because they are Scryfall's: POR 118† is a different printing from POR 118.
const NUMBER = String.raw`[^\s*()[\]]*\d[^\s*()[\]]*`;
const XMAGE = new RegExp(String.raw`\[([A-Za-z0-9]{2,6}):(${NUMBER})\]`);
// Lazy name, end-anchored: the LAST "(SET) NUM" is the printing, so a name with
// parentheses of its own ("B.F.M. (Big Furry Monster) (UGL) 28") survives. A bare
// "foil" or "etched" only counts after a printing: Foil is also a card (Prophecy).
const PAREN = new RegExp(String.raw`^(.*?)\s*\(([A-Za-z0-9]{2,6})\)(?:\s+#?(${NUMBER}))?(?:\s+(foil|etched))?$`, 'i');
// Anchored on both ends so it never eats a name that ends in an uppercase word
// ("Pikachu V", "Mewtwo GX").
const PTCGL = /^(.+?)\s+([A-Z]{2,4})\s+(\d+[a-zA-Z]?)$/;

function parseDecklistLine(line) {
  // The longest card name is under 150 characters. Bounding the line bounds the
  // backtracking of the patterns above on a pasted wall of text.
  if (String(line ?? '').length > 500) return null;
  const match = String(line ?? '').match(/^\s*(\d+)x?\s+(.+?)\s*$/i);
  if (!match) return null;
  let rest = match[2];
  let set_code;
  let collector_number;

  // Etched is a foil finish (decks ask only "foil?"), and its own for a collection.
  let etched = /\*(?:E|etched)\*/i.test(rest);
  let foil = etched || /\*(?:F|foil)\*/i.test(rest);
  rest = rest.replace(/\*[^*\s]*\*/g, ' ');

  const xmage = rest.match(XMAGE);
  if (xmage) {
    [, set_code, collector_number] = xmage;
    rest = rest.replace(xmage[0], ' ');
  }
  // Archidekt's [Category] and ^Label^ tags name nothing about the card.
  rest = rest.replace(/\[[^\]]*\]|\^[^^]*\^/g, ' ').replace(/\s+/g, ' ').trim();

  if (!set_code) {
    const paren = rest.match(PAREN);
    const ptcgl = !paren && rest.match(PTCGL);
    if (paren) {
      [, rest, set_code, collector_number] = paren;
      foil = foil || !!paren[4];
      etched = etched || /^etched$/i.test(paren[4] || '');
    } else if (ptcgl) {
      [, rest, set_code, collector_number] = ptcgl;
    }
  }

  const name = rest
    .replace(/\s*#\d+[a-zA-Z]?$/, '')       // "#63"
    .replace(/\s+\d+[a-zA-Z]?$/, '')        // a bare trailing collector number
    .trim();
  if (!name) return null;
  return { quantity: parseInt(match[1], 10), name, set_code, collector_number, foil, ...(etched ? { etched } : {}) };
}

// A decklist's card lines, each with the part of the deck it is in: `board`
// ('main', 'side', or null for a Maybeboard card) and `commander`, from its section
// headings, "SB:" prefixes and category tags (shared/decklist.mjs readDecklist), plus
// `row` and `line`.
function parseDecklist(text) {
  return readDecklist(text, parseDecklistLine);
}

// ManaBox's plain-text export is a decklist: `2 Card Name (SET) 123`, with `*F*`
// for foil copies and `*E*` for etched ones. Only lines naming a printing count,
// since the collection import files exact printings; the rest are headings
// ("// COMMANDER", "// SIDEBOARD"). Duplicate lines are grouped because an export
// may list one printing in several sections, and a printing whose lines add up to
// no copies is dropped. With `lines`, each item also names the first line it was
// read from (`row`, `raw`), which an import's preview reports for a line that
// matched nothing.
//
// A sideboard card is a copy like any other, so for a collection a printing in the
// deck and its sideboard is one item of every copy of it, and an "SB:" line counts
// (it used to be skipped). MTG Arena's companion, listed twice for one card, counts
// once. With `boards` (a deck being made from the list), the deck and its sideboard
// stay apart instead: each item has the `board` and `commander` it was listed with,
// and a Maybeboard card, which no part of the deck holds, is left out.
function parseManaboxText(data, { lines = false, boards = false } = {}) {
  if (typeof data !== 'string') return [];
  const items = new Map();

  for (const parsed of parseDecklist(data)) {
    if (!parsed.set_code || !parsed.collector_number) continue;
    if (boards && !parsed.board) continue;

    const { name, set_code, collector_number } = parsed;
    // A ★ number is only ever printed in foil (Seventh Edition's black-bordered
    // foils), which is why this used to read the star as a foil marker.
    const printing = parsed.etched ? 'Etched' : (parsed.foil || collector_number.includes('★') ? 'Holofoil' : 'Normal');
    const key = `${set_code.toLowerCase()}|${collector_number.toLowerCase()}|${printing}${boards ? `|${parsed.board}` : ''}`;
    const item = items.get(key) || {
      name,
      set_code,
      collector_number,
      quantity: 0,
      condition: 'Near Mint',
      printing,
      game: 'mtg',
      ...(boards ? { board: parsed.board, commander: false } : {}),
      ...(lines ? { row: parsed.row, raw: { line: parsed.line } } : {}),
    };
    item.quantity += parsed.quantity;
    if (boards && parsed.commander) item.commander = true;
    items.set(key, item);
  }

  return [...items.values()].filter(item => item.quantity > 0);
}

module.exports = {
  CONDITION_MAP,
  PRESETS,
  MAPPABLE_FIELDS,
  squash,
  parseQuantity,
  parsePrice,
  printingFrom,
  conditionFrom,
  languageFrom,
  flagFrom,
  tagsFrom,
  gameFrom,
  detectPreset,
  presetById,
  guessColumns,
  readMapping,
  readCsv,
  parseCsvRecords,
  parseCsvImport,
  parseThirdPartyCSV,
  parseDecklistLine,
  parseDecklist,
  parseManaboxText,
  isWishlistRow
};
