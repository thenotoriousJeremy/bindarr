import { useEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { matchUsers } from '../../utils/userChoices';
import { useT } from '../../utils/i18n';

// Users of this server, found by typing part of their name, as many as wanted. `users` is
// who there is ([{ id, username }], undefined until loaded), `picked` who was picked, and
// `typed` what is in the field, which can also be a name that is not in the list.
export default function UserPicker({ id, users, picked, onPicked, typed, onTyped, disabled }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1); // nobody, until an arrow or a letter: Enter then sends the form
  const fieldRef = useRef(null);
  const listRef = useRef(null);
  const options = open && users ? matchUsers(typed, users, picked) : [];
  const on = Math.min(at, options.length - 1);

  useEffect(() => {
    if (open) listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, on]);

  const pick = (user) => { onPicked([...picked, user]); onTyped(''); setAt(-1); };
  const drop = (user) => { onPicked(picked.filter(one => one.id !== user.id)); fieldRef.current?.focus(); };

  const onKeyDown = (e) => {
    // 229: Safari's Enter that ends a composition says it is not part of one.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      const down = e.key === 'ArrowDown';
      if (!open) setAt(0);
      else if (options.length) setAt(on < 0 ? (down ? 0 : options.length - 1) : (on + (down ? 1 : options.length - 1)) % options.length);
    } else if (e.key === 'Enter' && open && options[on]) {
      e.preventDefault();
      pick(options[on]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Backspace' && !e.repeat && !typed && picked.length) {
      onPicked(picked.slice(0, -1));
    }
  };

  return (
    <>
      {/* Above the field, where the open list does not cover them. */}
      {picked.length > 0 && (
        <ul className="members-picked">
          {picked.map(user => (
            <li key={user.id}>
              <button type="button" className="finder-chip filter-chip" disabled={disabled} aria-label={t('members.unpick', { name: user.username })} onClick={() => drop(user)}>
                <span>{user.username}</span> <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="set-picker">
        <input
          ref={fieldRef} id={id} type="text" role="combobox" className="input-control" disabled={disabled}
          aria-expanded={open && !!users} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={options[on] ? `${id}-${options[on].id}` : undefined}
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={200}
          placeholder={t('members.pick')} value={typed}
          onChange={(e) => { onTyped(e.target.value); setOpen(true); setAt(e.target.value.trim() ? 0 : -1); }}
          onClick={() => setOpen(true)} onBlur={() => { setOpen(false); setAt(-1); }} onKeyDown={onKeyDown}
        />
        <ChevronDown size={18} aria-hidden="true" />
        {open && users && (
          // Pressing in the list keeps the field focused, or it would close before the click.
          // eslint-disable-next-line jsx-a11y/interactive-supports-focus
          <div ref={listRef} id={`${id}-list`} role="listbox" aria-label={t('members.users')} className="set-picker-list" onMouseDown={(e) => e.preventDefault()}>
            {options.length > 0 ? (
              <ul role="presentation">
                {options.map((user, i) => (
                  // The field has the keyboard: arrows and Enter are its own (onKeyDown above).
                  // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                  <li key={user.id} id={`${id}-${user.id}`} role="option" aria-selected={i === on} onClick={() => pick(user)} onMouseMove={() => setAt(i)}>
                    <span>{user.username}</span>
                  </li>
                ))}
              </ul>
            ) : <p>{t(typed.trim() ? 'members.noMatch' : 'members.nobodyLeft')}</p>}
          </div>
        )}
      </div>
    </>
  );
}
