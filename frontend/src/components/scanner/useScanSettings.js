import { useState } from 'react';
import { isLanguageSupported } from '../../utils/languages';
import { fetchJson } from '../../utils/request';
import { useApi } from '../../utils/useApi';
import { MIN_FILL, STEADY_FRAMES_NEEDED, UPLOAD_WIDTH } from './scanConstants';

// The scanner's settings: what is being fed in (language and sets of `scanGame`), how it is
// scanned and what is shown. They are kept in this browser.

// A setting kept in localStorage: [value, set]. `read` makes the value of what is stored,
// null included.
function useStored(key, read) {
  const [value, setValue] = useState(() => read(localStorage.getItem(key)));
  const set = (next) => { setValue(next); localStorage.setItem(key, typeof next === 'boolean' ? String(Number(next)) : String(next)); };
  return [value, set];
}
const unlessOff = (stored) => stored !== '0';
const between = (min, max, fallback) => (stored) => {
  const n = parseFloat(stored);
  return n >= min && n <= max ? n : fallback;
};

const setsKey = (game, lang) => (lang === 'en' ? `scanner_set_${game}` : `scanner_set_${game}_${lang}`);
const readSets = (game, lang) => (localStorage.getItem(setsKey(game, lang)) || '').split(',').map(s => s.trim()).filter(Boolean);

// What the scanner looks at, `null` until it is the game's and language's own.
function useCatalogAnswer(path, game, lang) {
  const url = `${path}?game=${game}&lang=${encodeURIComponent(lang)}${path === '/api/sets' ? '&tree=1' : ''}`;
  const { data } = useApi(`scan:${url}`, async ({ signal }) => ({ url, answer: (await fetchJson(url, { signal })).data }));
  return data?.url === url ? data.answer : null;
}

export function useScanSettings(scanGame) {
  const [showDetectOutline, setShowDetectOutline] = useStored('scan_outline', unlessOff);
  // Whether a card the scan is sure of is added without asking. Scanning goes on either way.
  const [autoAdd, setAutoAdd] = useStored('scan_auto_add', unlessOff);
  // How many seconds a card lies still before it is scanned and added, 0 for at once, and
  // whether they are heard.
  const [timer, setTimer] = useStored('scan_timer', between(0, 10, 0));
  const [timerSound, setTimerSound] = useStored('scan_timer_sound', unlessOff);
  // The photo and the candidates behind the last scan, for working out a wrong match.
  const [showDebug, setShowDebug] = useStored('scan_debug', stored => stored === '1');
  // When the photo is taken by itself. The right values depend on the camera, the light and
  // the hand, so they can be changed; what is measured is shown beside them.
  const [minFill, setMinFill] = useStored('scan_min_fill', between(0.01, 1, MIN_FILL));
  const [minSteady, setMinSteady] = useStored('scan_min_steady', between(1, 10, STEADY_FRAMES_NEEDED));
  // How closely it looks: careful sends a larger photo, and waits for one frame more in
  // which the card lies still. Stored as the scale of four steps it once was.
  const [detail, setDetail] = useStored('scan_detail', stored => (['0', '1'].includes(stored) ? 1 : 3));
  const careful = detail === 3;
  const setCareful = (on) => { setDetail(on ? 3 : 1); setMinSteady(on ? STEADY_FRAMES_NEEDED : STEADY_FRAMES_NEEDED - 1); };

  // The language of the cards. A card's art and text are its language's, so it says which
  // catalog a scan is matched with, and what language each copy is recorded in. A game that
  // is not printed in it is scanned in English.
  const [langPicked, setScanLang] = useStored('scanner_lang', stored => stored || 'en');
  const scanLang = isLanguageSupported(scanGame, langPicked) ? langPicked : 'en';

  // The sets a scan is matched with, or none for all of them: fewer cards to tell apart make
  // it measurably more accurate. Kept for each game and language, as the codes of the
  // catalog, a set's and its subsets' (tokens, promos) side by side; the tree they are
  // picked in is a view of that list. A set is on when its own code is in it.
  const catalog = `${scanGame}|${scanLang}`;
  const [scanSetCodes, setScanSetCodes] = useState(() => readSets(scanGame, scanLang));
  const [setInput, setSetInput] = useState('');
  const [codesOf, setCodesOf] = useState(catalog);
  if (codesOf !== catalog) { setCodesOf(catalog); setScanSetCodes(readSets(scanGame, scanLang)); setSetInput(''); }
  const persistSets = (codes) => { setScanSetCodes(codes); localStorage.setItem(setsKey(scanGame, scanLang), codes.join(',')); };

  // Families with their subsets, and what the scanner holds of each:
  // { local, published, builtLangs, sets: { <setId>: { cached, embedded } } }.
  const setList = useCatalogAnswer('/api/sets', scanGame, scanLang) || [];
  const scanSets = useCatalogAnswer('/api/scan-sets', scanGame, scanLang);
  // Sets the scanner holds nothing of are left out: a filter that lists 523 sets where 40 are
  // built is mostly wrong answers.
  const [onlyBuiltSets, setOnlyBuiltSets] = useState(true);
  // Magic's sets are "mtg-<code>" in the list of sets and bare in the catalog.
  const setScanCode = (s) => (scanGame === 'mtg' ? (s.ptcgo_code || (s.id || '').replace(/^mtg-/, '')) : s.id);
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const hasCode = (code) => scanSetCodes.some(c => same(c, code));
  const without = (codes) => scanSetCodes.filter(c => !codes.some(code => same(c, code)));
  const toggleCode = (code) => persistSets(hasCode(code) ? without([code]) : [...scanSetCodes, code]);
  // A family takes its subsets along both ways. One of them taken off again leaves the
  // family on: the box is being fed in, but not its tokens.
  const toggleSetFamily = (s) => {
    const codes = [setScanCode(s), ...(s.children || []).map(c => c.code)];
    persistSets(hasCode(codes[0]) ? without(codes) : [...without(codes), ...codes]);
  };
  const gameSets = setList.filter(s => !s.game || s.game === scanGame);
  // Sets only the catalog knows (TCG Pocket's, TCGdex's own numbering) can be picked too.
  const strays = Object.entries(scanSets?.sets || {})
    .filter(([id, held]) => held.embedded > 0 && !gameSets.some(s => same(setScanCode(s), id) || (s.children || []).some(c => same(c.code, id))))
    .map(([id]) => ({ id, name: id.toUpperCase(), ptcgo_code: id, children: [] }));

  // A ready-made catalog knows its cards by a provider's ids, so each new card costs a call
  // to the provider before it can be shown (1 to 2 s for Pokémon). One built here is keyed
  // by this install's own cards. Said once, where it is so.
  const [localHint, setLocalHint] = useStored('scan_local_hint', stored => stored || '');

  return {
    showDetectOutline, setShowDetectOutline, autoAdd, setAutoAdd, timer, setTimer, timerSound, setTimerSound, showDebug, setShowDebug,
    minFill, setMinFill, minSteady, setMinSteady, careful, setCareful, uploadWidth: UPLOAD_WIDTH[careful ? 'careful' : 'quick'],
    scanGame, scanLang, setScanLang,
    scanSetCodes, persistSets, scanSetParam: scanSetCodes.join(','), setInput, setSetInput, scanSets,
    onlyBuiltSets, setOnlyBuiltSets, setScanCode, toggleCode, toggleSetFamily,
    // The languages the game has a catalog of its own in. Empty until that is known, and
    // then nothing is to be said about it.
    scanBuiltLangs: scanSets?.builtLangs || [],
    showLocalHint: !!scanSets && !scanSets.local && !!scanSets.published && localHint !== 'off',
    dismissLocalHint: () => setLocalHint('off'),
    // Newest first: what is fed in is nearly always a recent release.
    treeSets: [...gameSets, ...strays].reverse(),
    // Families, not codes: "3 sets" says more than the 41 codes they are.
    selectedSetCount: gameSets.filter(s => hasCode(setScanCode(s))).length,
  };
}
