// UI translation. Deliberately not a library: React context plus the platform's
// own Intl gives us plurals, number formatting and language names, which is the
// whole feature set we need. The pure part lives in translate.js.
//
// NOTE: this is the *interface* language. It has nothing to do with the language a
// card was printed in — that lives in utils/languages.js and is stored per
// collection entry. A German-speaking user may well collect Japanese cards, so the
// two settings never touch each other.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import en from '../locales/en.json';
import { pickLocale, translate, setActiveLocale } from './translate';
import { withoutStaleReload, reloadForStaleBuild } from './chunkReload';
import { keepLanguageOffline } from './registerSw';
import { showToast } from './toast';
import { nameCustomCards } from './games';
import { useNameDictionaries } from './useNameDictionaries';
import './i18n.css';

// Every *.json in ../locales is picked up automatically, so a translator only has
// to drop de.json beside en.json — no registry to update, no import to add. Each
// is its own lazily-fetched chunk, so shipping twenty languages costs a user
// nothing until they pick one. en is excluded from the glob because it is already
// in the main bundle above, as the per-key fallback for every translation.
const LOCALE_FILES = Object.fromEntries(
  Object.entries(import.meta.glob(['../locales/*.json', '!../locales/en.json']))
    .map(([path, load]) => [path.match(/([^/\\]+)\.json$/)[1], load])
);

// eslint-disable-next-line react-refresh/only-export-components
export const LOCALES = ['en', ...Object.keys(LOCALE_FILES).sort()];

// Language names come from the platform, not a hand-kept table: 'de' renders as
// "Deutsch" to a German speaker and "German" to an English one. Locale files must
// therefore be named with a real BCP-47 tag (de.json, pt-BR.json, zh-Hant.json).
// eslint-disable-next-line react-refresh/only-export-components
export const localeName = (code, inLocale = code) => {
  try {
    return new Intl.DisplayNames([inLocale], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
};

const Ctx = createContext(null);

// What follows the language outside components. Called before the render that shows it, so
// prices and names in it are already right.
const follow = (locale, dict) => {
  setActiveLocale(locale);
  nameCustomCards(translate(dict, en, locale, 'game.custom'), translate(dict, en, locale, 'game.customShort'));
};

// With a button, so a whole sentence stays up long enough to read.
const sayWhy = (message, close) => showToast(message, { onAction: () => {}, actionLabel: close });

// Whether the server answers, to tell "no connection" from "this build's files
// are gone" when a language fails to load. The worker leaves this request alone.
// eslint-disable-next-line no-restricted-syntax -- only whether it answers
const serverReachable = () => fetch('/api/health', { cache: 'no-store' })
  .then(res => res.ok, () => false);

export function I18nProvider({ children }) {
  const [{ locale, dict }, setLanguage] = useState(() => {
    const initial = localStorage.getItem('bindarr_ui_lang')
      || pickLocale(LOCALES, navigator.languages?.length ? navigator.languages : [navigator.language || 'en']);
    setActiveLocale(initial);
    return { locale: initial, dict: initial === 'en' ? en : null };
  });
  // The latest language asked for, so a slow load cannot undo a later choice.
  const wanted = useRef(locale);

  // The language to start with. If it cannot be loaded (offline, and not yet
  // saved), the app runs in English and says so. The saved choice is kept.
  useEffect(() => {
    if (dict) return undefined;
    let live = true;
    const fallBack = () => {
      follow('en', en);
      setLanguage({ locale: 'en', dict: en });
    };
    const load = LOCALE_FILES[locale];
    if (!load) { fallBack(); return undefined; }
    load().then(mod => {
      if (!live) return;
      follow(locale, mod.default || mod);
      setLanguage({ locale, dict: mod.default || mod });
    })
      .catch(() => {
        if (!live) return;
        sayWhy(translate(en, en, 'en', 'prefs.languageFallback', { language: localeName(locale, 'en') }),
          translate(en, en, 'en', 'common.close'));
        fallBack();
      });
    return () => { live = false; };
  }, [locale, dict]);

  useEffect(() => {
    document.documentElement.lang = locale;
    // Only a language that did load: a fallback must not replace the saved copy.
    if (dict && (dict !== en || localStorage.getItem('bindarr_ui_lang') === 'en')) keepLanguageOffline(locale);
  }, [locale, dict]);

  const value = useMemo(() => ({
    locale,
    // Loaded before it is applied, so a language that cannot be fetched leaves
    // the one on screen alone.
    setLocale: async (next) => {
      wanted.current = next;
      const apply = (nextDict) => {
        localStorage.setItem('bindarr_ui_lang', next);
        follow(next, nextDict);
        setLanguage({ locale: next, dict: nextDict });
      };
      const load = LOCALE_FILES[next];
      if (!load) { apply(en); return; }
      try {
        const mod = await withoutStaleReload(load);
        if (wanted.current === next) apply(mod.default || mod);
      } catch {
        const reachable = await serverReachable();
        if (wanted.current !== next) return;
        // With the server there, the failure is an old tab after an upgrade (or
        // a browser remembering the offline attempt): a reload fetches it.
        if (reachable) {
          localStorage.setItem('bindarr_ui_lang', next);
          if (reloadForStaleBuild()) return;
        }
        sayWhy(translate(dict, en, locale, 'prefs.languageOffline', { language: localeName(next, locale) }),
          translate(dict, en, locale, 'common.close'));
      }
    },
    // t('key') / t('key', { name: 'Ash' }) / t('cards.count', { count: 3 })
    t: (key, vars) => translate(dict, en, locale, key, vars),
  }), [locale, dict]);

  // Names of cards in other languages come from tables fetched on first use
  // (nameDictionaries.js). A new value when they land redraws every view that shows text,
  // with the English names it drew meanwhile. `t` stays the same one, so nothing loads again.
  const namesReady = useNameDictionaries();
  const shown = useMemo(() => ({ ...value, namesReady }), [value, namesReady]);

  // Hold the first paint until a non-English dictionary has landed, otherwise the
  // whole UI flashes English before swapping.
  if (!dict) return null;

  return <Ctx.Provider value={shown}>{children}</Ctx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useT() {
  const ctx = useContext(Ctx);
  // Components rendered outside the provider (and unit checks) still need a t().
  if (!ctx) return { locale: 'en', setLocale: () => {}, t: (key, vars) => translate(en, en, 'en', key, vars) };
  return ctx;
}
