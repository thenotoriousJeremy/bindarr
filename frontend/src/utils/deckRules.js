// The deck builder's side of shared/deckRules.mjs. The rules live there, in the one
// copy the server enforces too; this adds the parts only the UI needs — the
// sideboard each format allows, read from the game registry, and putting a rule
// warning into words.
import {
  rulesFor as formatRules, deckWarnings as ruleWarnings, sideboardRule,
} from '../../../shared/deckRules.mjs';
import { gameInfo } from './games.js';

export {
  formatNames, defaultFormat, defaultTargetSize, supportsAnyPrinting, defaultAnyPrinting,
  copyLimit, factsOf, isBasicEnergyOrLand, isBesideDeck, isOutsideDeck, isMtgToken, isSideboard, offersSideboard,
} from '../../../shared/deckRules.mjs';

// The rules a deck is held to, its sideboard among them (`sideboard`: null, or
// { max, companionOnly }, from shared/games.json deck.sideboard).
export function rulesFor(game, format) {
  const rules = formatRules(game, format);
  return { ...rules, sideboard: sideboardRule(gameInfo(game)?.deck?.sideboard, rules.format) };
}

// Everything the deck breaks under its format, its sideboard included.
export const deckWarnings = ({ game, format, cards }) =>
  ruleWarnings({ game, format, cards, sideboard: rulesFor(game, format).sideboard });

// Names in a list, cut short with the existing "(+N more)" so one wide warning
// cannot push the Deck Health panel off a phone screen.
const listNames = (t, names, max = 6) => {
  const shown = names.slice(0, max).join(', ');
  return names.length > max ? `${shown} ${t('deck.andMore', { count: names.length - max })}` : shown;
};

// One sentence per warning from deckWarnings(). `format` is the rules' own format
// name, so a deck saved under an old spelling still reads as the format it is held to.
export function ruleWarningText(t, warning, format) {
  switch (warning.code) {
    case 'size_exact':
      return t('deck.ruleSizeExact', { format, expected: warning.expected, actual: warning.actual });
    case 'size_min':
      return t('deck.ruleSizeMin', { format, min: warning.min, actual: warning.actual });
    case 'size_max':
      return t('deck.ruleSizeMax', { format, max: warning.max, actual: warning.actual });
    case 'copy_limit':
      return t('deck.ruleCopyLimit', { name: warning.name, count: warning.count, limit: warning.limit });
    case 'commander_missing':
      return t('deck.ruleCommanderMissing');
    case 'commander_too_many':
      return t('deck.ruleCommanderTooMany', { count: warning.count, max: warning.max });
    case 'commander_not_legal':
      return t('deck.ruleCommanderNotLegal', { name: warning.name });
    case 'commander_pair':
      return t('deck.ruleCommanderPair', { first: warning.names[0], second: warning.names[1] });
    case 'color_identity':
      return t('deck.ruleColorIdentity', {
        count: warning.cards.length,
        identity: warning.identity.length ? warning.identity.join('') : t('deck.colorless'),
        names: listNames(t, warning.cards.map(c => `${c.name} (${c.colors.join('')})`)),
      });
    case 'sideboard_size':
      if (warning.companionOnly) return t('deck.ruleSideboardCompanionOnly', { format, count: warning.count });
      if (warning.max === 0) return t('deck.ruleSideboardNone', { format, count: warning.count });
      return t('deck.ruleSideboardMax', { format, max: warning.max, actual: warning.count });
    case 'sideboard_not_companion':
      return t('deck.ruleSideboardNotCompanion', { format, count: warning.names.length, names: listNames(t, warning.names) });
    default:
      // Riftbound's own rules (shared/deckRules.mjs riftboundWarnings): one string
      // each under deck.rb.<rule>, with the warning's details as its placeholders.
      if (String(warning.code).startsWith('rb_')) return t(`deck.rb.${warning.code.slice(3)}`, warning);
      // Marvel Champions' (championsWarnings) are the same, under deck.ch.<rule>.
      if (String(warning.code).startsWith('ch_')) {
        const { code, names, aspects, ...rest } = warning;
        return t(`deck.ch.${code.slice(3)}`, { ...rest, ...(names ? { names: listNames(t, names) } : {}), ...(aspects ? { aspects: aspects.join(', ') } : {}) });
      }
      return warning.code;
  }
}
