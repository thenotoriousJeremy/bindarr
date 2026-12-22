// Decklist text: which part of a deck each line is in, read the same way wherever
// a decklist is read, and a deck written back out the way other apps read one.
//
// Read by deck creation's Quick Import (backend routes/decks.js), the collection
// import and Storage's box import (backend utils/csvMappers.js parseManaboxText),
// and the deck builder's Import dialog (frontend utils/deckText.js); written by the
// deck builder's Export. The grammar of one card line ("4 Lightning Bolt (2X2) 117
// *F*") is each side's own line parser (csvMappers.parseDecklistLine,
// deckText.parseDeckLine), handed in.
//
// A plain ES module with no imports: the backend require()s it (Node 22.12+), the
// browser and device mode's bundle import it.

// The headings that name a part of a deck, as they read once their decoration is
// off: "//SIDEBOARD", "// Sideboard", "[SIDEBOARD]", "SIDEBOARD:", "Sideboard (15)"
// and MTG Arena's and MTGO's bare "Sideboard" all read "sideboard". Yu-Gi-Oh!'s
// Extra Deck is kept in a deck's main list (shared/deckRules.mjs), so it is main.
const SECTION_NAMES = {
  main: ['deck', 'main', 'maindeck', 'main deck', 'mainboard', 'main board', 'extra', 'extra deck'],
  side: ['sideboard', 'side board', 'side', 'sb', 'side deck', 'sidedeck'],
  commander: ['commander', 'commanders'],
  companion: ['companion', 'companions'],
  maybe: ['maybeboard', 'maybe board', 'maybe', 'considering'],
};

// Decoration around a heading's words (comment marks, brackets, markdown, a colon)
// and a count after them ("Sideboard (15)", "Main Deck: 60", "Sideboard 15 cards").
const LEAD = /^[\s/#!=*_~[(-]+/;
const TRAIL = /[\s\]):=*_~-]+$/;
const COUNT = /\s*\(?\d+\s*(?:cards?)?$/;

// The part of a deck a heading line names: 'main', 'side', 'commander',
// 'companion', 'maybe', or null for any other line.
export function sectionOf(line) {
  let words = String(line ?? '').trim().toLowerCase();
  // A heading is a word or two. The bound also keeps the patterns above cheap on
  // a pasted wall of text.
  if (!words || words.length > 40) return null;
  for (let i = 0; i < 2; i++) words = words.replace(LEAD, '').replace(TRAIL, '').replace(COUNT, '');
  words = words.replace(TRAIL, '').replace(/\s+/g, ' ');
  for (const [section, names] of Object.entries(SECTION_NAMES)) {
    if (names.includes(words)) return section;
  }
  return null;
}

// Archidekt writes a card's categories after it, "1x Pyroblast (ice) 213
// [Sideboard{noDeck}]": a category named for a part of the deck puts the card
// there. XMage's "[M10:146]" names a printing, not a part.
function tagSection(line) {
  for (const [, inner] of String(line).matchAll(/\[([^\]]*)\]/g)) {
    for (const tag of inner.split(',')) {
      const section = sectionOf(tag.replace(/\{[^}]*\}/g, ''));
      if (section && section !== 'main') return section;
    }
  }
  return null;
}

// One spelling of a card name for telling two lines apart: MTG Arena has written
// "Lurrus of the Dream Den" for "Lurrus of the Dream-Den".
const fold = (name) => String(name ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// The ways a catalogue may spell a typed card name. Riftbound's legends and
// champions are "Vex, Gloomist" in the lists deck sites write (Piltover Archive)
// and mostly "Vex - Gloomist" in RiftCodex, so a search tries both. Only there: in
// other games the comma is part of the name ("Atraxa, Praetors' Voice").
export function nameSpellings(name, game) {
  const typed = String(name ?? '').trim();
  if (game !== 'riftbound') return [typed];
  return [...new Set([typed, typed.replace(/\s*,\s*/, ' - '), typed.replace(/\s+[-–]\s+/, ', ')])];
}

// Every card line of a decklist, in order, as `parseLine` read it plus:
//   board      'main' or 'side', or null for a card no part of the deck holds (a
//              Maybeboard or Considering section): an import into a deck leaves it
//              out, and an import into the collection takes it like any other line.
//   commander  true for a card under a Commander heading (or tag).
//   row, line  the line's number (from 1) and its text.
//
// A section runs from its heading to the next one. A line `parseLine` cannot read
// is a heading: one naming a part of the deck starts that part, and any other
// ("// Creatures", "Pokémon: 12", "Total Cards: 60") starts plain main deck again,
// so the categories a list is grouped by never carry the sideboard on past them.
//
// A blank line separates nothing, with one exception: a Commander or Companion
// section ends at the first blank line after its cards, because ManaBox ends its
// commander there ("// COMMANDER", the commander, a blank line, then the deck with
// no heading of its own). An MTGO list that sets its sideboard off with a blank
// line alone is read as one deck: blank lines also separate the groups of a list
// (Pokémon TCG Live's Pokémon, Trainer and Energy), and guessing which blank line
// is the sideboard's would move cards that belong in the deck.
//
// Two kinds of line say their own part: MTGO's "SB: 2 Pyroblast", and Archidekt's
// category tags ("[Sideboard]", "[Maybeboard{noDeck}]", "[Commander{top}]"). And MTG
// Arena lists a companion twice, under Companion and again in the Sideboard, for
// one card: a companion the sideboard names too is read once, and one it does not
// name is a sideboard card, which is where a companion waits.
export function readDecklist(text, parseLine) {
  const lines = [];
  let section = 'main';
  let sectionCards = 0;
  String(text ?? '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line) {
      if (sectionCards > 0 && (section === 'commander' || section === 'companion')) section = 'main';
      return;
    }
    const sb = /^sb:\s*/i.exec(line);
    const body = sb ? line.slice(sb[0].length) : line;
    const parsed = parseLine(body);
    if (!parsed) {
      if (!sb) {
        section = sectionOf(line) || 'main';
        sectionCards = 0;
      }
      return;
    }
    sectionCards++;
    lines.push({ parsed, section: sb ? 'side' : (tagSection(body) || section), row: index + 1, line });
  });

  const sideboarded = new Set(lines.filter(l => l.section === 'side').map(l => fold(l.parsed.name)));
  return lines
    .filter(l => !(l.section === 'companion' && sideboarded.has(fold(l.parsed.name))))
    .map(({ parsed, section, row, line }) => ({
      ...parsed,
      board: section === 'maybe' ? null : (section === 'side' || section === 'companion' ? 'side' : 'main'),
      commander: section === 'commander',
      row,
      line,
    }));
}

// --- Writing -----------------------------------------------------------------

// The heading a written sideboard goes under: the word MTG Arena, MTGO, Moxfield
// and Cockatrice all read back, after a blank line.
export const SIDEBOARD_HEADING = 'Sideboard';

const copies = (cards) => cards.reduce((n, c) => n + (Number(c.quantity) || 0), 0);

// One card's line. The set code is the stored set id uppercased: Pokémon TCG Live
// and MTG Arena use their own abbreviations, which are not always ours, so a
// foreign tool may want the code fixed by hand; Bindarr reads its own lines back
// by name when the printing does not match.
function cardLine(c, format) {
  const set = String(c.set_id || c.set_code || '').toUpperCase();
  const num = c.number || '';
  if (format === 'mtga') return `${c.quantity} ${c.name}${set ? ` (${set})` : ''}${num ? ` ${num}` : ''}`;
  if (format === 'ptcgl') return `${c.quantity} ${c.name}${set ? ` ${set}` : ''}${num ? ` ${num}` : ''}`;
  return `${c.quantity} ${c.name}`;
}

// What a deck still needs to buy, one entry per card: every copy it lists, in
// both boards, less the copies owned (`owned_qty`, the same on each of a card's
// rows), as TCGplayer Mass Entry lines want them.
export function buylistNeeds(cards) {
  const byCard = new Map();
  for (const c of cards || []) {
    if (!c) continue;
    const key = c.id || c.card_id || c.name;
    const entry = byCard.get(key) || { name: c.name, quantity: 0, owned: 0 };
    entry.quantity += Number(c.quantity) || 0;
    entry.owned = Math.max(entry.owned, Number(c.owned_qty) || 0);
    byCard.set(key, entry);
  }
  return [...byCard.values()]
    .map(e => ({ name: e.name, quantity: Math.max(0, e.quantity - e.owned) }))
    .filter(e => e.quantity > 0);
}

// A deck's cards (rows with `board`, as GET /api/decks/:id gives them) as text:
//   mtga     MTG Arena: its Commander section (with `commanders`), Deck, and the
//            Sideboard after a blank line. Moxfield and the deck sites read it.
//   ptcgl    Pokémon TCG Live: the main deck grouped Pokémon, Trainer, Energy,
//            a "Sideboard: N" group when there is one, then the main deck's total.
//   plain    "4 Card Name" lines, the sideboard after a blank line and its heading.
//   buylist  the copies still to buy (buylistNeeds), as TCGplayer Mass Entry lines.
// `commanders` is whether the deck's format has a command zone: a deck moved to
// another format keeps the crowns it had, and writes no Commander section for them.
export function writeDecklist(cards, format = 'ptcgl', { commanders = true } = {}) {
  if (!cards || !cards.length) return '';

  if (format === 'buylist') {
    return buylistNeeds(cards).map(e => `${e.quantity} ${e.name}`).join('\n');
  }

  const main = cards.filter(c => c.board !== 'side');
  const side = cards.filter(c => c.board === 'side');

  if (format === 'ptcgl') {
    const groups = { 'Pokémon': [], 'Trainer': [], 'Energy': [] };
    for (const c of main) {
      const st = String(c.supertype || '').toLowerCase();
      if (st.includes('pok')) groups['Pokémon'].push(c);
      else if (st.includes('energy')) groups['Energy'].push(c);
      else groups['Trainer'].push(c);
    }
    const out = [];
    for (const [key, g] of [...Object.entries(groups), [SIDEBOARD_HEADING, side]]) {
      if (!g.length) continue;
      out.push(`${key}: ${copies(g)}`);
      g.forEach(c => out.push(cardLine(c, 'ptcgl')));
      out.push('');
    }
    out.push(`Total Cards: ${copies(main)}`);
    return out.join('\n');
  }

  const line = (c) => cardLine(c, format === 'mtga' ? 'mtga' : 'plain');
  const blocks = [];
  if (format === 'mtga') {
    const leading = commanders ? main.filter(c => c.is_commander) : [];
    if (leading.length) blocks.push(['Commander', ...leading.map(line)]);
    blocks.push(['Deck', ...main.filter(c => !leading.includes(c)).map(line)]);
  } else if (main.length) {
    blocks.push(main.map(line));
  }
  if (side.length) blocks.push([SIDEBOARD_HEADING, ...side.map(line)]);
  return blocks.map(b => b.join('\n')).join('\n\n');
}
