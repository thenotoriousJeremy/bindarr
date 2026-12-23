import { memo, useEffect, useRef, useState } from 'react';
import { ArrowLeft, PackageOpen, Search } from 'lucide-react';
import DemoNotice from './DemoNotice';
import PreconDeck from './PreconDeck';
import PreconDone from './PreconDone';
import { failureText } from '../../utils/apiError';
import { useCurrentGame } from '../../utils/currentGame';
import { gameLabel, offersPrecons, preconGames } from '../../utils/games';
import { useT } from '../../utils/i18n';
import { goToTab, navigate, setTabParam, useTabParam } from '../../utils/router';
import { routePath } from '../../utils/routes';
import { sendJson } from '../../utils/request';
import { switchGame } from '../../utils/switchGame';
import { takePrecons } from '../../utils/preconAsk';
import { useAdoptGame } from '../../utils/useAdoptGame';
import { runUndo } from '../../utils/undo';
import { useApi } from '../../utils/useApi';
import { usePhone } from '../../utils/useMediaQuery';

const DEMO = !!import.meta.env?.VITE_DEMO;
const AT_ONCE = 100;
const TYPING_MS = 250;

// "Add a ready-made deck": one of the decks MTGJSON lists (routes/precons.js), found by
// its name or its set's. What is in it and what it is worth show beside the list, and it
// goes in as cards, as a deck, or both. The open one is in the address. On a phone it
// takes the place of the list.
function PreconPage({ active = true, offline = false, onChanged, showToast }) {
  const { t } = useT();
  const offered = offersPrecons(useCurrentGame()) && !DEMO;
  const phone = usePhone();
  const file = useTabParam('precons');
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const [type, setType] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(null);
  const [done, setDone] = useState(null);

  const [game] = preconGames();
  useAdoptGame(active, (file && !DEMO && game) || null, 'deck');

  // From a card search that found decks as well (PreconMatches.jsx).
  useEffect(() => { if (active) { const from = takePrecons(); if (from) setText(from); } }, [active]);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text.trim()), TYPING_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const query = new URLSearchParams({ q: asked, type, limit: String(AT_ONCE) });
  const { data, error, refetch } = useApi(offered && active ? `/api/precons?${query}` : null);
  const decks = data?.decks || [];
  const typeName = (value) => (value === 'secret-lair' ? t('precon.secretLair') : value);

  const field = useRef(null);
  useEffect(() => { if (active && !phone) field.current?.focus({ preventScroll: true }); }, [active, phone]);
  useEffect(() => { if (active && phone) window.scrollTo(0, 0); }, [active, phone, file]);

  // One after another is no walk that Back should retrace.
  const open = (next) => { setRefused(null); setDone(null); setTabParam('precons', next, { replace: !!file && !!next }); };

  const add = async (deck, how) => {
    setBusy(true);
    setRefused(null);
    try {
      const { data: made } = await sendJson('/api/precons/import', 'POST', { file, ...how });
      setDone({ ...made, name: made.deck?.name || deck.name });
      setTabParam('precons', null);
      window.scrollTo(0, 0);
      onChanged();
    } catch (err) {
      setRefused({ text: failureText(t, err, 'precon.errImport'), cards: err.body?.unresolved || [] });
    }
    setBusy(false);
  };
  const undo = async () => {
    setBusy(true);
    let ok = !done.batch_id || (await runUndo({ kind: 'history', batch: done.batch_id })).ok;
    if (ok && done.batch_id) setDone({ ...done, batch_id: null });
    if (ok && done.deck) {
      try { await sendJson(`/api/decks/${done.deck.id}`, 'DELETE'); } catch (err) { console.error(err); ok = false; }
    }
    setBusy(false);
    onChanged();
    if (ok) setDone({ undone: true, name: done.name }); else showToast(t('undo.failed'), { error: true });
  };

  if (DEMO) return <DemoNotice />;
  return (
    <div className="add-page precon-page">
      <div className="add-head"><h2>{t('precon.pageTitle')}</h2></div>
      {!offered && (
        <section className="glass-panel add-panel precon-other">
          <p>{t('precon.magicOnly')}</p>
          {game && <button type="button" className="btn btn-primary" onClick={() => switchGame(game)}>{t('precon.switch', { game: gameLabel(game, true) })}</button>}
        </section>
      )}
      {offered && done && <PreconDone done={done} busy={busy} onUndo={undo} onOpen={() => { setTabParam('deckbuilder', done.deck.id); goToTab('deckbuilder'); }} onSeeAll={() => navigate(routePath('collection'))} />}
      {offered && (
        <div className="add-columns">
          {!(phone && file) && (
            <section className="glass-panel add-panel precon-find" aria-label={t('precon.pageTitle')}>
              <div className="precon-search">
                <div className="slab-number">
                  <Search size={18} aria-hidden="true" />
                  <input ref={field} type="search" className="input-control" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('precon.find')} aria-label={t('precon.find')} />
                </div>
                <select className="select-control" value={type} onChange={(e) => setType(e.target.value)} aria-label={t('precon.type')}>
                  <option value="">{t('precon.allTypes')}</option>
                  {(data?.types || []).map(o => <option key={o.type} value={o.type}>{typeName(o.type)} ({o.count})</option>)}
                </select>
              </div>
              {error && <p className="add-hint" role="alert">{failureText(t, error, 'precon.errList')} <button type="button" className="finder-link" onClick={refetch}>{t('finder.retry')}</button></p>}
              {!data && !error && <p className="add-hint add-waiting" role="status"><span className="spinner finder-spinner" /> {t('common.loading')}</p>}
              {data && <p className="add-hint" role="status">{data.total > decks.length ? t('precon.narrow', { total: data.total, count: decks.length }) : t('precon.matches', { count: data.total })}</p>}
              <ul className="precon-list">
                {decks.map(d => (
                  <li key={d.fileName}>
                    <button type="button" aria-current={d.fileName === file || undefined} onClick={() => open(d.fileName)}>
                      <PackageOpen size={20} aria-hidden="true" />
                      <span><b>{d.name}</b><small>{[d.set_name || d.code, d.releaseDate?.slice(0, 4)].filter(Boolean).join(', ')}</small></span>
                      <small>{d.type}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {file ? (
            <section className="glass-panel add-panel precon-open">
              {phone && <button type="button" className="finder-link precon-back" onClick={() => open(null)}><ArrowLeft size={16} aria-hidden="true" /> {t('precon.allDecks')}</button>}
              <PreconDeck key={file} file={file} active={active} busy={busy} disabled={offline} refused={refused} onAdd={add} />
            </section>
          ) : !phone && <section className="glass-panel add-panel"><p className="add-hint precon-start">{t('precon.start')}</p></section>}
        </div>
      )}
    </div>
  );
}

// App draws on every toast, and what it passes here stays the same.
export default memo(PreconPage);
