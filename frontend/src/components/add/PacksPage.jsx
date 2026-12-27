import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import DemoNotice from './DemoNotice';
import PackCards from './PackCards';
import PreconDone from './PreconDone';
import SelectionBar from '../SelectionBar';
import { fold } from '../../../../shared/cardFind.mjs';
import { failureText } from '../../utils/apiError';
import { useCurrentGame } from '../../utils/currentGame';
import { gameLabel, offersPacks, packGames, takesGame } from '../../utils/games';
import { useT } from '../../utils/i18n';
import { closeToTop, navigate, setTabParam, useTabParam } from '../../utils/router';
import { routePath } from '../../utils/routes';
import { sendJson } from '../../utils/request';
import { switchGame } from '../../utils/switchGame';
import { runUndo } from '../../utils/undo';
import { useApi } from '../../utils/useApi';
import { usePhone } from '../../utils/useMediaQuery';

const DEMO = !!import.meta.env?.VITE_DEMO;
const NONE = [];
// "Add to", beside Unsorted and the user's own boxes: a new box for each pack.
const EACH = 'each';

// "Add packs", for a game without boosters: the same cards are in every copy of a product
// (routes/packs.js), so one is added by ticking it. What is ticked shows beside the list,
// with where it is to go. On a phone that is a second step, in the list's place.
function PacksPage({ active = true, offline = false, onChanged, showToast }) {
  const { t } = useT();
  const phone = usePhone();
  const current = useCurrentGame();
  const offered = offersPacks(current) && !DEMO;
  const [first] = packGames();
  const game = offered && current ? current : first;
  const [text, setText] = useState('');
  const [kind, setKind] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [where, setWhere] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const [done, setDone] = useState(null);

  // The first time, the server gets the game's whole card list before it answers.
  const { data, error, refetch } = useApi(offered && active ? `/api/packs?game=${game}` : null);
  const { data: locations, refetch: readBoxes } = useApi(offered && active ? '/api/locations' : null);
  const packs = data?.packs || NONE;
  // The kinds with the fewest packs first, so that none is far down the list.
  const kinds = useMemo(() => {
    const counts = new Map();
    for (const pack of packs) counts.set(pack.kind, (counts.get(pack.kind) || 0) + 1);
    return [...counts].sort((a, b) => a[1] - b[1]);
  }, [packs]);
  const words = fold(text).split(/\s+/).filter(Boolean);
  const shown = packs.filter(pack => (!kind || pack.kind === kind) && words.every(word => fold(pack.name).includes(word)));
  const chosen = packs.filter(pack => picked.has(pack.id));
  const copies = chosen.reduce((n, pack) => n + pack.copies, 0);
  const about = [t('packs.count', { count: chosen.length }), t('cards.nCards', { count: copies })].join(' · ');
  const boxes = (Array.isArray(locations) ? locations : NONE).filter(l => takesGame(l, game));

  const second = useTabParam('packs') === 'add' && phone && chosen.length > 0;
  const field = useRef(null);
  const head = useRef(null);
  const left = useRef(0); // how far down the list was when it was left
  useEffect(() => { if (active && !phone) field.current?.focus({ preventScroll: true }); }, [active, phone]);
  useLayoutEffect(() => {
    if (!phone) return;
    window.scrollTo(0, second ? 0 : left.current);
    if (second) head.current?.focus({ preventScroll: true });
  }, [phone, second]);

  const tick = (ids, on) => setPicked(before => {
    const after = new Set(before);
    for (const id of ids) if (on) after.add(id); else after.delete(id);
    return after;
  });
  const next = () => { left.current = window.scrollY; setRefused(''); setTabParam('packs', 'add'); };

  // The marks beside the packs, and the boxes to add to.
  const changed = () => { refetch(); readBoxes(); onChanged(); };

  const add = async () => {
    setBusy(true);
    setRefused('');
    try {
      const { data: made } = await sendJson('/api/packs/import', 'POST', {
        packs: chosen.map(pack => pack.id), boxes: where === EACH, location_id: where && where !== EACH ? Number(where) : null,
      });
      left.current = 0;
      setDone({ ...made, name: made.packs[0].name });
      setPicked(new Set());
      closeToTop('packs');
      changed();
    } catch (err) {
      setRefused(failureText(t, err, 'packs.errAdd'));
    }
    setBusy(false);
  };
  const undo = async () => {
    setBusy(true);
    const { ok } = await runUndo({ kind: 'history', batch: done.batch_id });
    setBusy(false);
    changed();
    if (ok) setDone({ undone: true, name: done.name, packs: done.packs }); else showToast(t('undo.failed'), { error: true });
  };

  if (DEMO) return <DemoNotice />;
  const several = done?.packs.length > 1 && t(done.undone ? 'packs.removed' : 'packs.added', { count: done.packs.length });
  const mark = (pack) => (pack.owned > 0 ? <em className="is-owned">{t('precon.have')}{pack.owned > 1 && ` ×${pack.owned}`}</em> : pack.have > 0 && <em>{pack.have}/{pack.copies}</em>);

  return (
    <div className="add-page precon-page packs-page">
      <div className="add-head"><h2>{t('packs.title')}</h2></div>
      {!offered && first && (
        <section className="glass-panel add-panel precon-other">
          <p>{t('packs.only', { game: gameLabel(first, true) })}</p>
          <button type="button" className="btn btn-primary" onClick={() => switchGame(first)}>{t('scan.switchTo', { game: gameLabel(first, true) })}</button>
        </section>
      )}
      {offered && done && !second && <PreconDone done={done} title={several || undefined} busy={busy} onUndo={undo} onSeeAll={() => navigate(routePath('collection'))} />}
      {offered && (
        <div className="add-columns">
          {!second && (
            <section className="glass-panel add-panel precon-find" aria-label={t('packs.title')}>
              <div className="precon-search">
                <div className="slab-number">
                  <Search size={18} aria-hidden="true" />
                  <input ref={field} type="search" className="input-control" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('packs.find')} aria-label={t('packs.find')} />
                </div>
                <select className="select-control" value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('panel.type')}>
                  <option value="">{t('sealed.allTypes')}</option>
                  {kinds.map(([name, count]) => <option key={name} value={name}>{name} ({count})</option>)}
                </select>
              </div>
              {error && <p className="add-hint" role="alert">{failureText(t, error, 'packs.errList')} <button type="button" className="finder-link" onClick={refetch}>{t('common.retry')}</button></p>}
              {!data && !error && <p className="add-hint add-waiting" role="status"><span className="spinner finder-spinner" /> {t('common.loading')}</p>}
              {data && shown.length === 0 && <p className="add-hint" role="status">{t('packs.none')}</p>}
              <div className="packs-list">
                {kinds.map(([name]) => {
                  const here = shown.filter(pack => pack.kind === name);
                  const rest = here.filter(pack => !pack.owned);
                  return here.length > 0 && (
                    <section key={name}>
                      <div className="packs-kind">
                        <h3>{name}</h3>
                        {rest.length > 1 && (
                          <button type="button" className="finder-link" disabled={rest.every(pack => picked.has(pack.id))} onClick={() => tick(rest.map(pack => pack.id), true)}>
                            {rest.length < here.length ? t('sets.selectMissing') : t('pick.allShort', { count: rest.length })}
                          </button>
                        )}
                      </div>
                      <ul>
                        {here.map(pack => (
                          <li key={pack.id}>
                            <label className="find-choice">
                              <input type="checkbox" checked={picked.has(pack.id)} onChange={(e) => tick([pack.id], e.target.checked)} />
                              <span><b>{pack.name}</b> <small>{[pack.release_date?.slice(0, 4), t('cards.nCards', { count: pack.copies })].filter(Boolean).join(' · ')}</small></span>
                              {mark(pack)}
                            </label>
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            </section>
          )}
          {(second || !phone) && (
            <section className="glass-panel add-panel packs-picked">
              {second && <button type="button" className="finder-link precon-back" onClick={() => setTabParam('packs', null)}><ArrowLeft size={16} aria-hidden="true" /> {t('packs.all')}</button>}
              {chosen.length === 0 ? <p className="add-hint precon-start">{t('packs.start')}</p> : (
                <>
                  <div className="add-panel-head">
                    <h3 ref={head} tabIndex={-1} aria-live="polite">{about}</h3>
                    <button type="button" className="finder-link" disabled={busy} onClick={() => setPicked(new Set())}>{t('pick.clear')}</button>
                  </div>
                  <label className="add-field">
                    <span>{t('add.where')}</span>
                    <select className="select-control" value={where} onChange={(e) => setWhere(e.target.value)} disabled={busy}>
                      <option value="">{t('cards.unsorted')}</option>
                      <option value={EACH}>{t('packs.newBox', { count: chosen.length })}</option>
                      {boxes.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </label>
                  <button type="button" className="btn btn-primary" onClick={add} disabled={busy || offline}>
                    {busy && <span className="spinner finder-spinner" />} {busy ? t('search.adding') : t('packs.add', { count: chosen.length })}
                  </button>
                  {refused && <p className="import-problem" role="alert">{refused}</p>}
                  <div className="packs-contents">{chosen.map(pack => <PackCards key={pack.id} pack={pack} />)}</div>
                </>
              )}
            </section>
          )}
        </div>
      )}
      {phone && !second && chosen.length > 0 && (
        <SelectionBar about={about} onClear={() => setPicked(new Set())} actions={[{ key: 'next', label: t('common.next'), Icon: ArrowRight, main: true, solid: true, onSelect: next }]} />
      )}
    </div>
  );
}

// App draws on every toast, and what it passes here stays the same.
export default memo(PacksPage);
