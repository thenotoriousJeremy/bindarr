import { useEffect, useRef } from 'react';
import { CircleCheck, Undo2 } from 'lucide-react';
import { joinNames } from '../../utils/translate';
import { useT } from '../../utils/i18n';

// What became of the last list, above the panels that take the next one. `done` is POST
// /api/import's answer with `left`, how many of its lines stayed out, or { undone }, how
// many copies went again, once it was taken back.
export default function ImportDone({ done, busy, onUndo, onSave, onSeeAll }) {
  const { t } = useT();
  const head = useRef(null);
  useEffect(() => { head.current.focus({ preventScroll: true }); }, [done]);
  const undone = done.undone !== undefined;
  const says = (key, count) => count > 0 && <li key={key}>{t(`importer.${key}`, { count })}</li>;

  return (
    <section className="glass-panel import-done">
      <CircleCheck size={28} aria-hidden="true" />
      <div>
        <h3 ref={head} tabIndex={-1}>{undone ? t('importer.undone', { count: done.undone }) : done.count || !done.wishlisted ? t('importer.done', { count: done.count }) : t('importer.doneWishlist', { count: done.wishlisted })}</h3>
        {!undone && (
          <ul>
            {done.count > 0 && says('doneWishlist', done.wishlisted)}
            {says('doneHere', done.already)}
            {says('doneNoRoom', done.full)}
            {says('doneRefused', done.refused)}
            {done.places_created.length > 0 && <li>{t('importer.donePlaces', { names: joinNames(done.places_created.map(p => p.name)) })}</li>}
            {done.left > 0 && <li>{t('importer.doneLeftOut', { count: done.left })} <button type="button" className="finder-link" onClick={onSave}>{t('importer.saveThem')}</button></li>}
          </ul>
        )}
      </div>
      <div className="import-ways">
        {!undone && done.batch_id && <button type="button" className="btn btn-secondary" disabled={busy} onClick={onUndo}><Undo2 size={16} aria-hidden="true" /> {t('importer.undo')}</button>}
        {!undone && <button type="button" className="btn btn-primary" onClick={onSeeAll}>{t('importer.seeAll')}</button>}
      </div>
    </section>
  );
}
