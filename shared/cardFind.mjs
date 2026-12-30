// The one search box: how a typed line is read, and how card names are matched.
//
// "charizard 151 holo", "006", "mew 151", "bolt m10 under $3", "in kanto binder lp"
// and "set:151 is:trade" all go into the same box. parseLine() turns the line into
// words to look for in card names and CHIPS (a set, a number, a finish, a place...)
// that narrow the result; createNameIndex() answers which names have those words.
//
// Pure functions and no imports, so the backend (backend/src/finder), the browser
// and the phone's bundle share one copy. What a line means depends on what exists —
// which sets, which card names, which boxes the user owns — so the caller passes
// that in as `ctx` (see parseLine).

// ---------------------------------------------------------------- folding

// Symbols card names are printed with, as people type them.
const SYMBOLS = {
  'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'ß': 'ss', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i', '×': 'x',
  '★': ' star ', '☆': ' star ', '◇': ' prism star ', '♢': ' prism star ', 'δ': ' delta ', '♀': ' female ', '♂': ' male ',
};
const SYMBOL_RE = new RegExp(`[${Object.keys(SYMBOLS).join('')}]`, 'g');

// Text as it is compared: lower case, no accents or apostrophes, punctuation as a
// space, one space between words. "Lt. Surge's Raichu" -> "lt surges raichu",
// "Flabébé" -> "flabebe", "Charizard ★" -> "charizard star", "sv03.5" stays.
// Letters of every script are kept; hiragana reads as the katakana cards use.
export function fold(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/['’‘\u0060´ʼ′]/g, '')
    .replace(SYMBOL_RE, ch => SYMBOLS[ch])
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/[\u3041-\u3096]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    // A dot stays between two digits only.
    .replace(/\.(?!\d)/g, ' ').replace(/(^|\D)\./g, '$1 ')
    .replace(/[^\p{L}\p{N}\p{M}.]+/gu, ' ')
    .trim();
}

// Scripts written without spaces between words: matched anywhere in a name.
const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
export const isUnspaced = (word) => UNSPACED.test(word);
// Any script but Latin: a line in one is not looking for an English printing.
export const isForeignScript = (text) => /[\u0400-\u04ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(String(text || ''));

// A collector number as it is compared: '006', '#6', '6/102' -> '6'; 'TG01' -> 'tg1';
// 'OP01-001' -> 'op1-1'.
export function numberKey(raw) {
  return String(raw ?? '').toLowerCase().split('/')[0].replace(/[#\s]+/g, '').replace(/_/g, '-')
    .replace(/(^|\D)0+(?=\d)/g, '$1');
}

// Numbers in the order a binder has them: 2 before 10, 143 before 143a, TG1 last.
export function compareNumbers(a, b) {
  const x = numberKey(a).match(/\d+|\D+/g) || [];
  const y = numberKey(b).match(/\d+|\D+/g) || [];
  for (let i = 0; i < x.length && i < y.length; i++) {
    if (x[i] === y[i]) continue;
    const [m, n] = [/^\d/.test(x[i]), /^\d/.test(y[i])];
    if (m && n) return Number(x[i]) - Number(y[i]);
    return m !== n ? (m ? -1 : 1) : x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

// ---------------------------------------------------------------- the line

// The line cut at its spaces, a "quoted part" kept whole. Curly quotes, which phone
// keyboards type, count as straight ones.
export function splitLine(text) {
  const out = [];
  let piece = '';
  let quoted = false;
  for (const ch of String(text ?? '').replace(/[“”„«»]/g, '"')) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && /\s/.test(ch)) { if (piece) out.push(piece); piece = ''; } else piece += ch;
  }
  if (piece) out.push(piece);
  return out;
}

// The same line without one of its chips (chip.at: the pieces it was read from).
export const without = (text, chip) => splitLine(text).filter((_, i) => !chip.at.includes(i)).join(' ');

const CONDITIONS = {
  nm: 'Near Mint', 'near mint': 'Near Mint', mint: 'Near Mint',
  lp: 'Lightly Played', 'lightly played': 'Lightly Played',
  mp: 'Moderately Played', 'moderately played': 'Moderately Played',
  hp: 'Heavily Played', 'heavily played': 'Heavily Played',
  dmg: 'Damaged', damaged: 'Damaged',
};
const FINISHES = {
  holo: 'Holofoil', holofoil: 'Holofoil', foil: 'Holofoil', holographic: 'Holofoil',
  reverse: 'Reverse Holofoil', 'reverse holo': 'Reverse Holofoil', 'reverse foil': 'Reverse Holofoil', 'reverse holofoil': 'Reverse Holofoil', 'rev holo': 'Reverse Holofoil',
  normal: 'Normal', nonfoil: 'Normal', 'non foil': 'Normal', nonholo: 'Normal', 'non holo': 'Normal',
  '1st edition': '1st Edition', 'first edition': '1st Edition', '1st ed': '1st Edition', '1st': '1st Edition',
  etched: 'Etched', 'etched foil': 'Etched', promo: 'Promo',
};
const STATES = {
  mine: 'mine', owned: 'mine', have: 'mine', my: 'mine', 'my cards': 'mine',
  missing: 'missing', need: 'missing',
  want: 'want', wanted: 'want', wishlist: 'want',
  trade: 'trade', 'for trade': 'trade', trades: 'trade',
  favorite: 'fav', favorites: 'fav', favourite: 'fav', favourites: 'fav', fav: 'fav',
  duplicate: 'dupes', duplicates: 'dupes', dupes: 'dupes', doubles: 'dupes', spares: 'dupes', extras: 'dupes',
};
const CHINESE = ['Chinese (Traditional)', 'Chinese (Simplified)'];
const LANGUAGES = {
  english: ['English'], eng: ['English'],
  japanese: ['Japanese'], jp: ['Japanese'], jpn: ['Japanese'], '日本語': ['Japanese'],
  german: ['German'], deutsch: ['German'],
  french: ['French'], francais: ['French'],
  spanish: ['Spanish'], espanol: ['Spanish'],
  italian: ['Italian'], italiano: ['Italian'],
  portuguese: ['Portuguese'], portugues: ['Portuguese'],
  korean: ['Korean'], '한국어': ['Korean'],
  russian: ['Russian'],
  chinese: CHINESE, 'traditional chinese': [CHINESE[0]], 'simplified chinese': [CHINESE[1]],
};
// Read only after lang: ("de" and "it" are words).
const LANGUAGE_CODES = {
  en: ['English'], ja: ['Japanese'], de: ['German'], fr: ['French'], es: ['Spanish'], it: ['Italian'], pt: ['Portuguese'], ko: ['Korean'], ru: ['Russian'],
  zh: CHINESE, zht: [CHINESE[0]], 'zh tw': [CHINESE[0]], zhs: [CHINESE[1]], 'zh cn': [CHINESE[1]],
};
const GRADERS = { psa: 'PSA', bgs: 'BGS', cgc: 'CGC', sgc: 'SGC', tag: 'TAG', ags: 'AGS', ace: 'ACE' };
// Words that only join the others up: "holo cards in the kanto binder".
const FILLER = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'is', 'for', 'from', 'with', 'and', 'card', 'cards', 'set', 'number', 'no', 'nr', 'type', 'condition', 'finish', 'price', 'tag', 'tagged', 'edition']);

// What a keyword before a colon asks for. Every other keyword of the filter language
// (shared/scryfallQuery.mjs: qty>=4, added<30d, t:goblin, -r:common) goes on to it
// as it was typed.
const KEYS = {
  set: 'set', s: 'set', e: 'set', edition: 'set',
  number: 'no', num: 'no', no: 'no', cn: 'no',
  in: 'loc', box: 'loc', binder: 'loc', container: 'loc', place: 'loc', storage: 'loc',
  tag: 'tag', is: 'is', cond: 'cond', condition: 'cond', finish: 'fin', print: 'fin',
  lang: 'lang', language: 'lang', price: 'price', value: 'price', worth: 'price',
  type: 'kind', t: 'kind', ink: 'kind', rarity: 'rar', r: 'rar', year: 'year',
};
const KEYWORD = /^(-?)([a-z]+)(!=|<=|>=|:|=|<|>)(.*)$/i;
const COMPARE = /^(<=|>=|<|>)(.*)$/;
// 6, #6, 006/165, TG12/TG30, 143a; and a whole code: OP01-001, LOB-EN001, m10-146.
const NUMBER = /^#?(?:[a-z]{0,5}\d{1,5}[a-z★]?|[a-z]{1,5}\d{0,3}(?:\.\d)?-[a-z]{0,3}\d{1,4}[a-z]?)(?:\/[a-z]{0,5}\d+)?$/i;
// Terms joined by "or", or in brackets, or a /pattern/: the filter language reads
// such a line as a whole.
const isWholeQuery = (text) => /(?:^|[\s(])-?[a-z]+(?:!=|<=|>=|[:=<>])[^\s)]/i.test(text)
  && (/[()]/.test(text) || /\s(?:or|and)\s/i.test(text) || /[:=\s]\/[^\s/]/.test(text));

const money = (s) => { const m = /^[$€£¥]?(\d+(?:[.,]\d+)?)[$€£¥]?$/.exec(String(s).trim()); return m ? Number(m[1].replace(',', '.')) : null; };
const unquote = (s) => String(s).replace(/"/g, '').trim();
const quote = (s) => (/\s/.test(s) ? `"${s}"` : s);
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : null);
// Something the user or a source named, by its whole name or by the start of a word.
const called = (list, p) => {
  const same = list.filter(x => x.key === p);
  return same.length ? same : list.filter(x => ` ${x.key}`.includes(` ${p}`));
};

// Read one line.
//
// ctx:
//   isWord(w)       some card name of the game has a word starting with w
//   isWholeWord(w)  ... has exactly this word
//   isPhrase(p)     some card name starts with these words
//   isName(p)       these words are a whole card name
//   sets            [{ name, key, codes, ids }]: key is fold(name), codes lower case
//   places, tags    [{ id, name, key }] the user's boxes, binders and tags
//   kinds           Map: folded word -> { value, label }  (fire, blue, amethyst)
//   rarities        Map: folded rarity -> [the stored spellings]
//   finishes        the finishes the game's cards come in (stored values)
//   years           (year) => the ids of the sets released in it
// options:
//   filters         read a word that is both a card word and a filter as the filter
//   setNumbers      false: "151" beside other words is a number, never the set 151
//
// Returns { src, chips, words, wordAt, bad, also, both }:
//   src    the line in pieces
//   chips  [{ k, v, val, at }]  k: set no year fin cond lang kind rar over under st loc
//          tag grade syntax; val is what to show, at the pieces it was read from
//   words  folded words to find in names; wordAt their pieces
//   exact  the words are one whole card name in quotes: that card and no other
//   bad    [{ text, at, code, params }] filters that could not be read; the rest applies
//   also   [{ k, val, text }] another way to read it, as a line of its own
//   both   the set a lone number is also the name of ("151")
export function parseLine(text, ctx, { filters = false, setNumbers = true } = {}) {
  const src = splitLine(text).slice(0, 40);
  const out = { src, chips: [], words: [], wordAt: [], exact: false, bad: [], also: [], both: null };
  if (isWholeQuery(src.join(' '))) {
    out.chips.push({ k: 'syntax', v: src.join(' '), val: src.join(' '), at: src.map((_, i) => i) });
    return out;
  }

  // Each piece as one or more tokens: t the folded word, s its piece.
  const tk = src.flatMap((raw, s) => {
    if (KEYWORD.test(raw) || COMPARE.test(raw) || /^[-!]["\p{L}\p{N}]/u.test(raw)) return [{ t: '', s, raw, op: true }];
    const said = unquote(raw);
    const name = /^".+"$/.test(raw) && ctx.isName(fold(said));
    if (name) return fold(said).split(' ').map(t => ({ t, s, raw: said, name }));
    if (NUMBER.test(said)) return [{ t: fold(said.split('/')[0]), s, raw: said, num: true }];
    return fold(said).split(' ').filter(Boolean).map(t => ({ t, s, raw: said }));
  });
  const plain = (i) => i < tk.length && !tk[i].op;
  const phrase = (i, l) => tk.slice(i, i + l).map(x => x.t).join(' ');
  const pieces = (i, l) => [...new Set(tk.slice(i, i + l).map(x => x.s))];
  // The longest run of plain words from i that `test` accepts: [length, answer].
  const longest = (i, max, test) => {
    let room = 0;
    while (room < max && plain(i + room)) room++;
    for (let l = room; l > 0; l--) { const hit = test(phrase(i, l)); if (hit) return [l, hit]; }
    return null;
  };
  // Both return how many tokens they used up.
  const chip = (i, l, k, v, val, extra) => { out.chips.push({ k, v, val, at: pieces(i, l), ...extra }); return l; };
  const wrong = (i, l, code, params) => {
    out.bad.push({ text: pieces(i, l).map(s => src[s]).join(' '), at: pieces(i, l), code, params });
    return l;
  };
  // A card word beats a filter, unless this reading prefers filters. A filter typed
  // whole beats a name that merely starts with it (holo, Holon's Magneton).
  const taken = (p) => !filters && (p.includes(' ') ? ctx.isPhrase(p) : ctx.isWholeWord(p));
  const free = (p, hit) => (hit && !taken(p) ? hit : null);

  const setsExactly = (p) => ctx.sets.filter(s => s.key === p);
  const setsCoded = (w) => ctx.sets.filter(s => s.codes.includes(w));
  const some = (list) => (list.length ? list : null);
  const finishOf = (p) => { const f = own(FINISHES, p); return f && ctx.finishes.includes(f) ? f : null; };
  const rarityOf = (p) => ctx.rarities.get(p) || null;

  // The sets a run of words means: a whole set name, a set code, or the start of
  // words only sets use. `sure`: the line says it is a set.
  const setAt = (i, sure) => {
    const { t: w, raw, num } = tk[i];
    const digits = /^\d+$/.test(w);
    if (!sure && num && (/[#/]/.test(raw) || (digits && (!setNumbers || out.chips.some(c => c.k === 'set'))))) return null;
    const exact = longest(i, 8, p => some(setsExactly(p)) && (sure || !taken(p)) && setsExactly(p));
    if (exact || digits) return exact;
    // "lor tg05": the letters of the number say which part of the set, "LOR:TG".
    const part = tk[i + 1]?.num ? /^[a-z]+/.exec(tk[i + 1].t) : null;
    const coded = (part && some(setsCoded(w + part[0]))) || setsCoded(w);
    if (coded.length && (sure || filters || !ctx.isWord(w))) return [1, coded];
    if (!sure && (w.length < 4 || num || (!filters && ctx.isWord(w)))) return null;
    const begun = longest(i, 6, p => (p.length > (sure ? 1 : 3) ? some(called(ctx.sets, p)) : null));
    // "151 fire" is the Fire cards of 151, not FireRed & LeafGreen as well.
    return begun && begun[0] === 1 && !sure && ctx.kinds.has(w) ? null : begun;
  };
  const putSet = (i, l, hits, said) => {
    // A set has a name per language and one id, and an id per source and one name.
    const ids = [...new Set(hits.flatMap(s => s.ids))];
    const many = Math.min(ids.length, new Set(hits.map(s => s.key)).size);
    return chip(i, l, 'set', { ids }, many === 1 ? hits[0].name : capital(said), many > 1 ? { many } : {});
  };
  const putMany = (i, l, k, hits, said) => chip(i, l, k, hits.map(x => x.id),
    hits.length === 1 ? hits[0].name : capital(said), hits.length > 1 ? { many: hits.length } : {});
  const placeAt = (i) => longest(i, 5, p => some(called(ctx.places, p)));
  const range = (i, l, cmp, amount) => chip(i, l, cmp[0] === '>' ? 'over' : 'under', amount, amount, cmp.length > 1 ? { equal: true } : {});

  // key:value, key>value. 0 when it is part of a name after all.
  const keyword = (i) => {
    const m = KEYWORD.exec(tk[i].raw);
    if (!m) return 0;
    const [, minus, name, cmp] = m;
    const key = minus ? null : own(KEYS, name.toLowerCase());
    const equals = cmp === ':' || cmp === '=';
    let value = unquote(m[4]);
    let l = 1;
    // "price > 20": the value is the next word. "Type: Null", "Circle of Protection:
    // Red": a colon and then a space is a name; so is "Type:Null", a card.
    if (!value && cmp !== ':' && plain(i + 1)) { value = unquote(tk[i + 1].raw); l = 2; }
    if (!value) return cmp === ':' ? 0 : wrong(i, l, 'emptyValue', { keyword: `${name}${cmp}` });
    const p = fold(value);
    if (cmp === ':' && ctx.isPhrase(fold(`${name} ${value}`))) return 0;
    if (key === 'price') {
      const amount = money(value);
      if (amount == null) return wrong(i, l, 'invalidPrice', { term: pieces(i, l).map(s => src[s]).join(' ') });
      if (cmp === '!=') return wrong(i, l, 'unsupportedComparator', { keyword: name, comparator: cmp });
      if (equals) range(i, l, '>=', amount);
      return range(i, l, equals ? '<=' : cmp, amount);
    }
    if (equals && key === 'set') {
      const hits = some(setsExactly(p)) || some(setsCoded(p)) || (p ? called(ctx.sets, p) : []);
      return hits.length ? putSet(i, l, hits, value) : wrong(i, l, 'noSet', { value });
    }
    if (equals && key === 'no') return chip(i, l, 'no', numberKey(value), value.replace(/^#/, ''));
    if (equals && (key === 'loc' || key === 'tag')) {
      const hits = p ? called(key === 'loc' ? ctx.places : ctx.tags, p) : [];
      return hits.length ? putMany(i, l, key, hits, value) : wrong(i, l, key === 'loc' ? 'noPlace' : 'noTag', { value });
    }
    if (equals && key === 'cond') { const c = own(CONDITIONS, p); return c ? chip(i, l, 'cond', c, c) : wrong(i, l, 'invalidCondition', { value }); }
    if (equals && key === 'fin') { const f = finishOf(p); return f ? chip(i, l, 'fin', f, f) : wrong(i, l, 'invalidFinish', { value }); }
    if (equals && key === 'lang') { const c = own(LANGUAGE_CODES, p) || own(LANGUAGES, p); return c ? chip(i, l, 'lang', c, c[0]) : wrong(i, l, 'invalidLanguage', { value }); }
    if (equals && key === 'year') { const ids = ctx.years(value); return ids.length ? chip(i, l, 'year', { ids }, value) : wrong(i, l, 'noSet', { value }); }
    if (equals && key === 'is' && own(STATES, p)) return chip(i, l, 'st', STATES[p], STATES[p]);
    if (equals && key === 'is' && finishOf(p)) return chip(i, l, 'fin', finishOf(p), finishOf(p));
    if (equals && key === 'kind' && ctx.kinds.has(p)) return chip(i, l, 'kind', ctx.kinds.get(p).value, ctx.kinds.get(p).label);
    if (equals && key === 'rar') {
      const known = rarityOf(p) || [...ctx.rarities].filter(([k]) => ` ${k}`.includes(` ${p}`)).flatMap(([, v]) => v);
      if (known.length) return chip(i, l, 'rar', known, known[0]);
    }
    return chip(i, l, 'syntax', `${minus}${name}${cmp}${quote(value)}`, pieces(i, l).map(s => src[s]).join(' '));
  };

  // ">20", "<$5", "> 20"
  const comparison = (i) => {
    const m = COMPARE.exec(tk[i].raw);
    if (!m) return 0;
    const l = !m[2] && plain(i + 1) ? 2 : 1;
    const amount = money(l === 2 ? tk[i + 1].raw : m[2]);
    return amount == null ? wrong(i, l, 'invalidPrice', { term: tk[i].raw }) : range(i, l, m[1], amount);
  };
  // -word leaves cards out, !"name" asks for exactly that name: the filter language's.
  const signed = (i) => (/^[-!]/.test(tk[i].raw) ? chip(i, 1, 'syntax', tk[i].raw, tk[i].raw) : 0);

  // Plain words that are filters, each by its longest run.
  const TABLES = [
    ['cond', 2, p => free(p, own(CONDITIONS, p))],
    ['fin', 2, p => free(p, finishOf(p))],
    ['st', 2, p => free(p, own(STATES, p))],
    ['lang', 2, p => free(p, own(LANGUAGES, p))],
    ['tag', 4, p => free(p, ctx.tags.find(x => x.key === p))],
    ['rar', 5, p => free(p, rarityOf(p))],
  ];
  const asFilter = (i) => {
    for (const [k, max, read] of TABLES) {
      const hit = longest(i, max, read);
      if (!hit || (k === 'rar' && hit[0] === 1 && setsExactly(tk[i].t).length)) continue;
      const [l, v] = hit;
      if (k === 'tag') return chip(i, l, k, [v.id], v.name);
      return chip(i, l, k, v, k === 'lang' || k === 'rar' ? v[0] : v);
    }
    return 0;
  };
  const asWords = (i, l) => {
    for (const x of tk.slice(i, i + l)) for (const w of x.t.split(' ')) { out.words.push(w); out.wordAt.push(x.s); }
    return l;
  };

  const word = (i) => {
    const { t: w, raw, num } = tk[i];
    const next = plain(i + 1) ? tk[i + 1].t : '';
    let hit;
    if (tk[i].name) return asWords(i, tk.filter(x => x.s === tk[i].s).length);

    // A number that is also a set, alone in the box: both (the caller shows both).
    if (tk.length === 1 && /^\d+$/.test(raw)) [out.both = null] = setsExactly(w);
    if (w === 'set' && next && (hit = setAt(i + 1, true))) return putSet(i, hit[0] + 1, hit[1], phrase(i + 1, hit[0]));

    // in kanto, in the kanto binder, box 3 (which may be called just that)
    if (/^(in|box|binder)$/.test(w) && next) {
      const named = w === 'in' ? null : placeAt(i);
      if (named && named[0] > 1) return putMany(i, named[0], 'loc', named[1], phrase(i, named[0]));
      let from = i + 1;
      while (w === 'in' && plain(from + 1) && /^(the|my|a)$/.test(tk[from].t)) from++;
      if ((w === 'in' || !taken(`${w} ${next}`)) && (hit = placeAt(from))) return putMany(i, from - i + hit[0], 'loc', hit[1], phrase(from, hit[0]));
    }

    // over 20, under $5, more than 10
    if (/^(over|above|under|below|more|less)$/.test(w)) {
      const l = next === 'than' ? 2 : 1;
      const amount = plain(i + l) ? money(tk[i + l].raw) : null;
      if (amount != null) return range(i, l + 1, /over|above|more/.test(w) ? '>' : '<', amount);
      if (!taken(w) || i + l >= tk.length) return l;
    }

    // psa 10, bgs 9.5, graded, slabs. "Ace" and "tag" are words, so they need the grade.
    if (own(GRADERS, w)) {
      const grade = /^\d{1,2}(\.5)?$/.test(next) && Number(next) <= 10 ? Number(next) : null;
      if (grade != null) return chip(i, 2, 'grade', { grader: GRADERS[w], grade }, `${GRADERS[w]} ${grade}`);
      if (!/^(ace|tag)$/.test(w) && !taken(w)) return chip(i, 1, 'grade', { grader: GRADERS[w], grade: null }, GRADERS[w]);
    }
    if (/^(graded|slabs?)$/.test(w) && !taken(w)) return chip(i, 1, 'grade', { grader: null, grade: null }, '');

    // R2-D2, 1996 World Champion: a name, not a number.
    if (num && !filters && (hit = longest(i, 6, p => p.includes(' ') && ctx.isPhrase(p)))) return asWords(i, hit[0]);
    if (!num || w === '1st') { const used = asFilter(i); if (used) return used; }
    if ((hit = setAt(i))) return putSet(i, hit[0], hit[1], phrase(i, hit[0]));
    if (filters && w.length > 3 && (hit = placeAt(i))) return putMany(i, hit[0], 'loc', hit[1], phrase(i, hit[0]));

    // 006, #4, 199/165, TG12. A word with a digit that a card is called by is a word.
    if (num && (/^\d/.test(w) || /[#/]/.test(raw) || !ctx.isWord(w))) {
      const years = filters && /^(19|20)\d\d$/.test(w) ? ctx.years(w) : [];
      if (years.length) return chip(i, 1, 'year', { ids: years }, w);
      const [said, of] = raw.replace(/^#/, '').split('/');
      const dash = said.lastIndexOf('-');
      // m10-146, swsh7-215: a set's code and the number in it. OP01-001 is both.
      const coded = dash > 0 ? setsCoded(fold(said.slice(0, dash))) : [];
      return chip(i, 1, 'no', numberKey(said), raw.replace(/^#/, ''), {
        ...(/^\d+$/.test(of || '') ? { of: Number(of) } : {}),
        ...(coded.length ? { inSet: { ids: coded.flatMap(s => s.ids), v: numberKey(said.slice(dash + 1)) } } : {}),
      });
    }
    if (ctx.kinds.has(w) && !taken(w)) return chip(i, 1, 'kind', ctx.kinds.get(w).value, ctx.kinds.get(w).label);
    // A joining word, or the start of a longer one still being typed.
    if (FILLER.has(w) && (!taken(w) || (i > 0 && i === tk.length - 1 && w.length < 4))) return 1;
    return asWords(i, 1);
  };

  for (let i = 0; i < tk.length;) {
    if (!tk[i].op) { i += word(i); continue; }
    const used = keyword(i) || comparison(i) || signed(i);
    // Part of a name after all: its words, read in its place.
    if (!used) tk.splice(i, 1, ...fold(unquote(tk[i].raw)).split(' ').filter(Boolean).map(t => ({ t, s: tk[i].s, raw: t })));
    i += used;
  }

  out.exact = tk.some(x => x.name) && new Set(out.wordAt).size === 1;

  // What the line could mean instead, each as a line to press.
  const offer = (k, val, said, at) => {
    if (out.also.length < 2) out.also.push({ k, val, text: src.map((p, s) => (s === at[0] ? said : at.includes(s) ? null : p)).filter(p => p != null).join(' ') });
  };
  if (!filters && !out.exact && out.words.length && out.words.length <= 6) {
    const [set] = setsExactly(out.words.join(' '));
    // MEW 4, as printed on a card of 151, is also a Mew with the number 4.
    const numbered = out.chips.some(c => c.k === 'no') && !out.chips.some(c => c.k === 'set');
    if (set) offer('set', set.name, `set:${quote(set.name.toLowerCase())}`, out.wordAt);
    out.words.forEach((w, i) => {
      const at = [out.wordAt[i]];
      if (out.wordAt.filter(s => s === at[0]).length > 1) return;
      const [one] = set ? [] : [...setsExactly(w), ...(numbered ? setsCoded(w) : [])];
      if (ctx.kinds.has(w)) offer('kind', ctx.kinds.get(w).label, `type:${w}`, at);
      else if (one) offer('set', one.name, `set:${w}`, at);
      else if (finishOf(w)) offer('fin', finishOf(w), `finish:${w}`, at);
      else if (rarityOf(w)) offer('rar', rarityOf(w)[0], `rarity:${w}`, at);
      else if (own(STATES, w) && w.length > 3) offer('st', STATES[w], `is:${w}`, at);
    });
  }
  // "mew 151" is the set first; the number is one press away.
  const digits = out.chips.find(c => c.k === 'set' && c.at.length === 1 && /^\d+$/.test(src[c.at[0]]));
  if (digits && src.length > 1) offer('no', src[digits.at[0]], `#${src[digits.at[0]]}`, digits.at);
  return out;
}

// Two readings of a line that come to the same thing need answering once.
export const sameReading = (a, b) => JSON.stringify([a.words, a.chips]) === JSON.stringify([b.words, b.chips]);

// ---------------------------------------------------------------- names

// How far apart two words are: letters added, dropped, changed or swapped. `whole`
// against all of b, `part` against its beginning, for a word still being typed.
const ROWS = [[], [], []];
function distance(a, b) {
  let [before, last, row] = ROWS;
  for (let j = 0; j <= b.length; j++) last[j] = j;
  for (let i = 1; i <= a.length; i++) {
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2] + 1);
      row[j] = d;
    }
    [before, last, row] = [last, row, before];
  }
  let part = last[b.length];
  for (let j = Math.max(1, a.length - 1); j < b.length; j++) part = Math.min(part, last[j]);
  return { whole: last[b.length], part };
}

// Which letters a text has, a bit each. An edit changes two of them at most, so two texts
// that differ in more are further apart than that without looking closer.
function lettersOf(text) {
  let bits = 0;
  for (let i = 0; i < text.length; i++) {
    const at = text.charCodeAt(i) - 97;
    if (at >= 0 && at < 26) bits |= 1 << at;
  }
  return bits;
}
function unlike(a, b) {
  let n = 0;
  for (let bits = a ^ b; bits; bits &= bits - 1) n++;
  return n;
}

// How well a name fits the words, best first: 0 the name itself, 1 it starts with
// them ("charizard" in "Charizard ex"), 2 it starts with them mid-word ("char"),
// 3 they are whole words further in ("Dark Charizard"), 4 the same mid-word, or the
// name starts with the first of them ("pika v"), 5 all there in another order, 6 only
// inside a word.
function rankOf(key, line, first) {
  if (key === line) return 0;
  if (key.startsWith(`${line} `)) return 1;
  if (key.startsWith(line)) return 2;
  if (` ${key} `.includes(` ${line} `)) return 3;
  if (` ${key}`.includes(` ${line}`) || key.startsWith(first)) return 4;
  return 5;
}

// Every card name of one game, and which of them a few typed words mean. Names are
// added as they become known; other names for a card (the one printed on it in
// another language) find it too. Answers in a few milliseconds with a hundred
// thousand cards behind it.
// The rank of the names that have the words only inside others ("zard").
export const INSIDE = 6;

export function createNameIndex() {
  const entries = [];          // { name, texts: [the name and its other names], keys: [those, folded], letters, n: cards }
  const byName = new Map();
  const posts = new Map();     // a word -> the entries that have it
  let sorted = null;           // the words in order, so a prefix is one stretch of them
  let phrases = null;          // the folded names in order, the same way

  // Count `count` more cards of this name; `others` are names it also goes by.
  function add(name, others = [], count = 1) {
    let entry = byName.get(name);
    if (!entry) { entry = { name, texts: [], keys: [], letters: [], n: 0, at: entries.length }; entries.push(entry); byName.set(name, entry); }
    entry.n += count;
    for (const text of [name, ...others]) {
      if (!text || entry.texts.includes(text)) continue;
      entry.texts.push(text);
      const key = fold(text);
      if (!key || entry.keys.includes(key)) continue;
      entry.keys.push(key);
      entry.letters.push(lettersOf(key));
      phrases = null;
      for (const w of new Set(key.split(' '))) {
        const list = posts.get(w);
        if (!list) { posts.set(w, [entry.at]); sorted = null; } else if (!list.includes(entry.at)) list.push(entry.at);
      }
    }
    return entry;
  }

  // Call an entry by another name. The one it had still finds it.
  function rename(entry, name) {
    byName.set(name, entry);
    entry.name = name;
    return add(name, [], 0);
  }

  const words = () => sorted || (sorted = [...posts.keys()].sort());
  // Where in a sorted list the strings starting with `p` begin.
  function lowest(list, p) {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < p) lo = mid + 1; else hi = mid; }
    return lo;
  }
  const isWord = (w) => { const all = words(); const at = lowest(all, w); return at < all.length && all[at].startsWith(w); };
  const isWholeWord = (w) => posts.has(w);
  const nameFrom = (p) => { const all = phrases || (phrases = entries.flatMap(e => e.keys).sort()); return all[lowest(all, p)] || ''; };
  const isPhrase = (p) => nameFrom(p).startsWith(p);
  const isName = (p) => p !== '' && nameFrom(p) === p;
  function having(w) {
    const found = new Set();
    const all = words();
    for (let i = lowest(all, w); i < all.length && all[i].startsWith(w); i++) for (const at of posts.get(all[i])) found.add(at);
    // Written without spaces: anywhere in the name.
    if (isUnspaced(w)) entries.forEach((e, at) => { if (e.keys.some(k => k.includes(w))) found.add(at); });
    return found;
  }

  // The entries that have every word: [{ entry, rank }], best first, then the names
  // most cards have. `exact`: only the one that is called just that. `inside` false:
  // not those that have the words only inside others.
  function match(said, exact = false, inside = !exact) {
    if (!said.length) return [];
    let hits = null;
    for (const w of [...said].sort((a, b) => b.length - a.length)) {
      const found = having(w);
      hits = hits ? new Set([...hits].filter(at => found.has(at))) : found;
      if (!hits.size) break;
    }
    const line = said.join(' ');
    let out = [...hits].map(at => ({ entry: entries[at], rank: Math.min(...entries[at].keys.map(k => rankOf(k, line, said[0]))) }));
    if (inside && !out.length && said.join('').length > 3) {
      // Typed as one word, or from the middle of one: "highsociety", "zard".
      out = entries.filter(e => e.keys.some(k => { const flat = k.replace(/ /g, ''); return said.every(w => flat.includes(w)); }))
        .map(entry => ({ entry, rank: INSIDE }));
    }
    if (exact) out = out.filter(x => x.rank === 0);
    return out.sort((a, b) => a.rank - b.rank || b.entry.n - a.entry.n || (a.entry.name < b.entry.name ? -1 : 1));
  }

  // The likeliest word for a misspelled one, or ''. The first letter is usually
  // right, and among equally near words the one on the most cards wins.
  function near(w) {
    if (w.length < 4 || isUnspaced(w)) return '';
    const reach = w.length > 5 ? 2 : 1;
    let best = '';
    let score = reach + 0.95;
    let most = 0;
    for (const x of words()) {
      if (x.length < w.length - 2 || x.length < 3) continue;
      if (x[0] !== w[0] && x[0] !== w[1] && x[1] !== w[0] && x[1] !== w[1]) continue;
      const { whole, part } = distance(w, x.length > w.length + 3 ? x.slice(0, w.length + 3) : x);
      const longer = x.length > w.length + 2;
      const s = (longer ? part + 0.3 : Math.min(whole, part + 0.3)) + (x[0] === w[0] ? 0 : 0.4);
      const cards = posts.get(x).length;
      if (s < score || (s === score && cards > most)) { score = s; best = x; most = cards; }
    }
    return best;
  }

  // The names a whole one with a slip in it is nearest to, "serra angl": the entries at
  // most a letter in five of it off, the nearest first and then what most cards have.
  function alike(line) {
    const reach = Math.min(3, Math.floor(line.length / 5) + (line.length === 4 ? 1 : 0));
    const letters = lettersOf(line);
    const out = [];
    for (const entry of reach ? entries : []) {
      let off = reach + 1;
      entry.keys.forEach((key, i) => {
        if (Math.abs(key.length - line.length) <= reach && unlike(entry.letters[i], letters) <= 2 * reach) off = Math.min(off, distance(line, key).whole);
      });
      if (off <= reach) out.push({ entry, off });
    }
    return out.sort((a, b) => a.off - b.off || b.entry.n - a.entry.n || (a.entry.name < b.entry.name ? -1 : 1)).map(x => x.entry);
  }

  // What to look for when nothing has all the words: the misspelled ones put right
  // and any that no name has left out, the nearest whole name, then without the one word
  // that rules the rest out ("shiny charizard"). The longest first. [] when there is
  // nothing to try.
  function corrected(said) {
    const fixed = said.map(w => (isWord(w) ? w : near(w))).filter(Boolean);
    const [whole] = said.length > 1 ? alike(said.join(' ')) : [];
    const tries = [fixed, ...(whole ? [whole.keys[0].split(' ')] : []), ...(fixed.length > 1 ? fixed.map((_, skip) => fixed.filter((w, at) => at !== skip)) : [])];
    return tries.filter(t => t.length && t.join(' ') !== said.join(' ') && match(t).length)
      .sort((a, b) => b.join('').length - a.join('').length);
  }

  // A few names to finish the line with, the likeliest first. A name is offered up to
  // its comma or dash ("Koma, Cosmos Serpent", "Elsa - Snow Queen").
  function complete(said, hits = match(said), most = 5) {
    const line = said.join(' ');
    if (line.length < 2) return [];
    const seen = new Map();
    for (const { entry, rank } of hits) {
      if (rank > 4) continue;
      const short = entry.name.split(/,| - | \/\/ | \(/)[0].trim().toLowerCase();
      const key = fold(short);
      if (!key || key === line || !` ${key}`.includes(` ${line}`)) continue;
      const known = seen.get(key) || { text: short, n: 0, first: key.startsWith(line) };
      known.n += entry.n;
      seen.set(key, known);
    }
    // What starts with the line counts for more than what has it further in.
    const weight = (x) => (x.n + 1) * (x.first ? 4 : 1);
    return [...seen.values()].sort((a, b) => weight(b) - weight(a)).slice(0, most).map(x => x.text);
  }

  return {
    add, rename, match, near, alike, corrected, complete, isWord, isWholeWord, isPhrase, isName,
    get: (name) => byName.get(name) || null, // the entry of exactly this name
    get size() { return entries.length; },
  };
}

// ---------------------------------------------------------------- showing it

// A name cut where the typed words matched it, to underline them:
// marks('Charizard ex', ['char']) -> [['Char', true], ['izard ex', false]].
export function marks(name, words) {
  const text = String(name ?? '');
  const said = (words || []).filter(Boolean);
  if (!said.length) return [[text, false]];
  const out = [];
  const put = (s, hit) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last && last[1] === hit) last[0] += s; else out.push([s, hit]);
  };
  for (const run of text.match(/[\p{L}\p{N}\p{M}'’]+|[^\p{L}\p{N}\p{M}'’]+/gu) || []) {
    const key = fold(run).replace(/ /g, '');
    let from = 0;
    let len = 0;
    for (const w of said) {
      const at = key.startsWith(w) ? 0 : isUnspaced(w) ? key.indexOf(w) : -1;
      if (at >= 0 && w.length > len) { from = at; len = w.length; }
    }
    if (!len) { put(run, false); continue; }
    // Letters of the original that make up the first `count` folded ones.
    const chars = [...run];
    const upTo = (count) => { let k = 0; while (k < chars.length && fold(chars.slice(0, k).join('')).replace(/ /g, '').length < count) k++; return k; };
    const a = from ? upTo(from) : 0;
    const b = upTo(from + len);
    put(chars.slice(0, a).join(''), false);
    put(chars.slice(a, b).join(''), true);
    put(chars.slice(b).join(''), false);
  }
  return out;
}
