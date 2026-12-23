import { useEffect, useRef } from 'react';
import { CircleCheck, Undo2 } from 'lucide-react';
import { useT } from '../../utils/i18n';

// What became of the last ready-made deck. `done` is POST /api/precons/import's answer
// with the deck's `name`, or { undone, name } once it was taken back.
export default function PreconDone({ done, busy, onUndo, onOpen, onSeeAll }) {
  const { t } = useT();
  const head = useRef(null);
  useEffect(() => { head.current.focus({ preventScroll: true }); }, [done]);
  const missing = done.unresolved || [];
  return (
    <section className="glass-panel import-done">
      <CircleCheck size={28} aria-hidden="true" />
      <div>
        <h3 ref={head} tabIndex={-1}>{t(done.undone ? 'precon.undone' : 'precon.done', { name: done.name })}</h3>
        {!done.undone && (
          <ul>
            {done.added > 0 && <li>{t('precon.resultAdded', { count: done.added })}</li>}
            {done.unplaced > 0 && <li>{t('precon.resultUnplaced', { count: done.unplaced })}</li>}
            {done.place && <li>{t('precon.resultBox')}</li>}
            {missing.length > 0 && <li>{t('precon.resultUnresolved', { count: missing.length })} {missing.map(u => `${u.count} ${u.name} (${u.set} ${u.number})`).join(', ')}</li>}
          </ul>
        )}
      </div>
      {!done.undone && (
        <div className="import-ways">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onUndo}><Undo2 size={16} aria-hidden="true" /> {t('importer.undo')}</button>
          {done.deck ? <button type="button" className="btn btn-primary" onClick={onOpen}>{t('precon.openDeck')}</button>
            : <button type="button" className="btn btn-primary" onClick={onSeeAll}>{t('importer.seeAll')}</button>}
        </div>
      )}
    </section>
  );
}
