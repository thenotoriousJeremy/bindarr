import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { emptySetsKey, matchSets } from '../utils/setList';
import { useSetList } from '../utils/useSetList';
import { gameLabel } from '../utils/games';
import { useT } from '../utils/i18n';

const CLOSED = { own: [], rest: [] };

// One of a game's sets, found by typing its name or code; `mine`, the ones with cards of
// the user's in them (useOwnSets), come first. `chosen` is the name of the one picked, and `lang` the card
// language, which decides what sets there are for Pokémon. `onPick({ id, name, lang })`.
export default function SetPicker({ id, game, lang = 'en', mine, chosen = '', active = true, onPick, inputRef }) {
  const { t } = useT();
  const { sets, loading, pending, error, refetch } = useSetList(game, lang, { active });
  const [typed, setTyped] = useState(null); // null while the list is closed
  const [at, setAt] = useState(0);
  const listRef = useRef(null);
  const open = typed !== null;
  const { own, rest } = open ? matchSets(typed, { mine, sets }) : CLOSED;
  const options = [...own, ...rest];
  const on = Math.min(at, options.length - 1);

  useEffect(() => {
    if (open) listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, on]);

  const show = (text) => { setTyped(text); setAt(0); };
  const close = () => setTyped(null);
  const pick = (set) => { close(); onPick({ id: set.id, name: set.name, lang: set.lang || lang }); };

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) show('');
      else if (options.length) setAt((on + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
    } else if (open && e.key === 'Enter') {
      e.preventDefault();
      if (options[on]) pick(options[on]);
    } else if (open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const group = (label, list, from) => list.length > 0 && (
    <ul role="group" aria-label={label}>
      <li role="presentation" className="set-picker-head">{label}</li>
      {list.map((set, i) => (
        // The field has the keyboard: arrows and Enter are its own (onKeyDown above).
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events
        <li key={set.id} id={`${id}-${from + i}`} role="option" aria-selected={from + i === on} onClick={() => pick(set)} onMouseMove={() => setAt(from + i)}>
          <span>{set.name}</span>
          <code>{set.code}</code>
          <small>{set.owned ? t('sets.ownedCards', { count: set.owned }) : set.year}</small>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="set-picker">
      <input
        ref={inputRef} id={id} type="text" role="combobox" className="input-control"
        aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && options.length ? `${id}-${on}` : undefined}
        autoComplete="off" autoCorrect="off" spellCheck={false}
        placeholder={chosen || t('sets.pickPlaceholder')} value={open ? typed : chosen}
        onChange={(e) => show(e.target.value)} onClick={() => { if (!open) show(''); }} onFocus={(e) => e.target.select()} onBlur={close} onKeyDown={onKeyDown}
      />
      <ChevronDown size={18} aria-hidden="true" />
      {open && (
        // Pressing in the list keeps the field focused, or it would close before the click.
        // eslint-disable-next-line jsx-a11y/interactive-supports-focus
        <div ref={listRef} id={`${id}-list`} role="listbox" aria-label={t('panel.set')} className="set-picker-list" onMouseDown={(e) => e.preventDefault()}>
          {group(t('sets.yourSets'), own, 0)}
          {group(t('sets.allSets'), rest, own.length)}
          {pending ? <p>{t('sets.listPending', { game: gameLabel(game) })}</p>
            : error ? <p>{t('sets.errList')} <button type="button" className="finder-link" onClick={refetch}>{t('common.retry')}</button></p>
              : options.length === 0 && <p>{loading ? t('common.loading') : t(emptySetsKey({ mine, sets, typed }), { game: gameLabel(game) })}</p>}
        </div>
      )}
    </div>
  );
}
