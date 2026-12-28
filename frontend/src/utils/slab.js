// A graded slab: what its label and the code on it say (components/add/SlabPage.jsx).
import { GRADERS, getPrintings } from './cardOptions.js';
import { usualFinish } from './addFlow.js';

export const GRADING = GRADERS.filter(g => g !== 'Raw');
export const isSlab = (copy) => !!copy?.grader && copy.grader !== 'Raw';

// "PSA 8", or the grader alone where there is no grade: a card can be in a slab because it
// is real, and no more.
export const slabName = (grader, grade) => (grade == null || grade === '' ? grader : `${grader} ${grade}`);

// PSA shortens the words of a grade: 'NM-MT 8' is Near Mint-Mint. They are on the label in
// English whatever the language of the card.
const WORDS = {
  'GEM MT': 'Gem Mint', MINT: 'Mint', 'NM-MT': 'Near Mint-Mint', NM: 'Near Mint', 'EX-MT': 'Excellent-Mint', EX: 'Excellent',
  'VG-EX': 'Very Good-Excellent', VG: 'Very Good', GOOD: 'Good', FR: 'Fair', PR: 'Poor',
};
export function gradeWords(label) {
  const [, short = '', plus = ''] = /^([A-Z][A-Z -]*?)(\+?)(?:\s+[\d.]+.*)?$/i.exec(String(label || '').trim()) || [];
  if (!short) return '';
  const known = WORDS[short.toUpperCase()];
  return `${known || short.toLowerCase().replace(/(^|[ -])[a-z]/g, letter => letter.toUpperCase())}${plus}`;
}

// The label in one line: "1999 POKEMON GAME CHARIZARD-HOLO #4 1ST EDITION".
export const labelText = (cert) => [cert.year, cert.brand, cert.subject, cert.card_number && `#${cert.card_number}`, cert.variety].filter(Boolean).join(' ');

// The finish a label names, if the card's game has it; else the one the card usually has.
export function labelFinish(cert, card) {
  const says = cert ? `${cert.subject || ''} ${cert.variety || ''}` : '';
  const told = /\b1ST\s*ED/i.test(says) ? '1st Edition' : /\bREV(ERSE)?\b/i.test(says) ? 'Reverse Holofoil'
    : /\bETCHED\b/i.test(says) ? 'Etched' : /\b(HOLO|HOLOFOIL|FOIL)\b/i.test(says) ? 'Holofoil' : null;
  return told && getPrintings(card.game).some(p => p.value === told) ? told : usualFinish(card, card.game);
}

// A number as it is kept. PSA's and AGS's are digits, whatever is typed between them;
// another grader's can have letters.
export const certNumber = (grader, text) => {
  const typed = String(text || '').normalize('NFKC').trim();
  return grader === 'PSA' || grader === 'AGS' ? typed.replace(/\D/g, '') : typed.replace(/^#/, '').trim().toUpperCase();
};

// A slab's code is the address of its page at the grader, or on an older one the bare
// number: { grader, number }, the grader null where only a number is there, or null for
// what is neither.
const SITES = [[/psacard\.com/i, 'PSA'], [/beckett(-[a-z]+)?\.com/i, 'BGS'], [/cgc[a-z]*\.com/i, 'CGC'], [/gosgc\.com/i, 'SGC'], [/taggrading\.com/i, 'TAG'], [/agscard\.com/i, 'AGS']];
const NUMBER = /^[A-Z]{0,3}\d{5,12}$/i;
export function readCode(text) {
  const code = String(text || '').trim();
  if (NUMBER.test(code)) return { grader: null, number: code.toUpperCase() };
  const [, grader] = SITES.find(([site]) => site.test(code)) || [];
  // The number is a part of the path or a value after it, and the last one of its kind.
  const number = grader && code.split(/[/?&=#]+/).filter(part => NUMBER.test(part)).at(-1);
  return number ? { grader, number: number.toUpperCase() } : null;
}

// The page a grader has for one slab, or null where its address isn't known (BGS, CGC, SGC)
// or the text is not plainly one number: an imported "PSA 10 82613901" would lead to somebody
// else's slab. AGS finds a number only with all eight digits.
const PAGES = {
  PSA: [/^\d{5,10}$/, number => `https://www.psacard.com/cert/${number}`],
  TAG: [/^[A-Z]{0,3}\d{5,12}$/, number => `https://my.taggrading.com/card/${number}`],
  AGS: [/^\d{1,8}$/, number => `https://agscard.com/feed/${number.padStart(8, '0')}/view`],
};
export function certPage(grader, text) {
  if (!Object.hasOwn(PAGES, grader)) return null;
  const [one, address] = PAGES[grader];
  const number = String(text || '').normalize('NFKC').trim().replace(/^#\s*/, '').toUpperCase();
  return one.test(number) ? address(number) : null;
}
