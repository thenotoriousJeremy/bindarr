import { useState } from 'react';
import { ArrowRight, Ellipsis, Pencil, Plus, Trash2, X } from 'lucide-react';
import MenuButton from '../MenuButton';
import Modal from '../Modal';
import { failureText } from '../../utils/apiError';
import { navigate } from '../../utils/router';
import { routePath } from '../../utils/routes';
import { useT } from '../../utils/i18n';
import { Face } from './parts';

const SHOWN = 6;

// The name of somebody who is not on this Bindarr, new or changed. `onSave(name)` does it.
function PersonDialog({ person, onSave, onClose }) {
  const { t } = useT();
  const [name, setName] = useState(person?.name || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSave(name.trim());
      onClose();
    } catch (err) {
      setError(failureText(t, err, 'transfer.external.errContact'));
      setBusy(false);
    }
  };
  const title = t(person ? 'trades.renamePerson' : 'trades.newPerson');
  return (
    <Modal onClose={onClose} label={title} dirty={name.trim() !== (person?.name || '') && !busy} className="glass-panel cards-dialog">
      <div className="add-sheet-head">
        <h2>{title}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      {!person && <p>{t('trades.personHint')}</p>}
      <form className="cards-save" onSubmit={save}>
        <input className="input-control" data-autofocus value={name} onChange={(e) => setName(e.target.value)} maxLength={100} aria-label={t('trades.personName')} placeholder={t('trades.personName')} />
        <button type="submit" className="btn btn-primary" disabled={!name.trim() || busy}>{t('common.save')}</button>
      </form>
      {error && <p role="alert" className="home-down">{error}</p>}
    </Modal>
  );
}

// Everybody you trade with, whether they are on this Bindarr or not. Pressing one starts a
// trade with them.
export default function People({ users, contacts, on, friends }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const [asked, setAsked] = useState(null);   // {} to add somebody, { person } to rename them
  const traded = (count, outside) => [outside && t('trades.outside'), count > 0 ? t('trades.tradesWith', { count }) : !outside && t('trades.noTradesYet')].filter(Boolean).join(' · ');
  const people = [
    ...users.map(user => ({ key: `user:${user.id}`, name: user.username, about: traded(user.trades) })),
    ...contacts.map(person => ({ key: `contact:${person.id}`, name: person.name, about: traded(person.deals, true), person })),
  ];
  const remove = (person) => { if (window.confirm(t('trades.confirmRemove', { name: person.name }))) on.removePerson(person); };
  return (
    <section className="glass-panel home-panel">
      <header>
        <h2>{t('trades.people')}</h2>
        <button type="button" className="finder-chip" onClick={() => setAsked({})}><Plus size={15} aria-hidden="true" /> {t('trades.addPerson')}</button>
      </header>
      {!people.length && <p className="home-note">{t('trades.noPeople')}</p>}
      {(all ? people : people.slice(0, SHOWN)).map(({ key, name, about, person }) => (
        <div key={key} className="home-row trade-person">
          <button type="button" onClick={() => on.tradeWith(key)} aria-label={t('trades.tradeWith', { name })}>
            <Face name={name} /><span><b>{name}</b><small>{about}</small></span>
          </button>
          {person && (
            <MenuButton label={t('trades.personMenu', { name })} buttonClassName="finder-tool" groups={[{ items: [
              { key: 'rename', label: t('trades.renamePerson'), Icon: Pencil, onSelect: () => setAsked({ person }) },
              { key: 'remove', label: t('trades.removePerson'), Icon: Trash2, danger: true, onSelect: () => remove(person) },
            ] }]}>
              <Ellipsis size={18} aria-hidden="true" />
            </MenuButton>
          )}
        </div>
      ))}
      {!all && people.length > SHOWN && <button type="button" className="finder-link" onClick={() => setAll(true)}>{t('trades.allPeople', { count: people.length })}</button>}
      {friends && <button type="button" className="finder-link" onClick={() => navigate(routePath('friends', 'trades'))}>{t('trades.friendsTrades')} <ArrowRight size={15} aria-hidden="true" /></button>}
      {asked && <PersonDialog person={asked.person} onClose={() => setAsked(null)} onSave={(name) => on.savePerson(asked.person, name)} />}
    </section>
  );
}
