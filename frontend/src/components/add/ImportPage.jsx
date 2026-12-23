import { memo, useEffect, useRef, useState } from 'react';
import ColumnMapper from './ColumnMapper';
import DemoNotice from './DemoNotice';
import ImportCheck from './ImportCheck';
import ImportDone from './ImportDone';
import ImportStart from './ImportStart';
import GameChips from '../GameChips';
import { cardsIn, gamesOf, importBody, importChoices, leftOut, leftOutFile, looksForeign, namesNoGame } from '../../utils/collectionImport';
import { failureText } from '../../utils/apiError';
import { fullBackup, restoreBackup } from '../../utils/fullBackup';
import { gameLabel, isGameEnabled } from '../../utils/games';
import { navigate } from '../../utils/router';
import { routePath } from '../../utils/routes';
import { ApiError, LatestRequest, isAbortError, sendJson } from '../../utils/request';
import { runUndo } from '../../utils/undo';
import { saveFile } from '../../utils/saveFile';
import { useAdoptGame } from '../../utils/useAdoptGame';
import { useApi } from '../../utils/useApi';
import { useGameSwitches, useOneGame, useShownGames } from '../../utils/currentGame';
import { useStableCallback, useStableHandlers } from '../../utils/useStableCallback';
import { useT } from '../../utils/i18n';

const DEMO = !!import.meta.env?.VITE_DEMO;

// "Bring in a list": a file another app wrote, or pasted text. It is read first (POST
// /api/import with `preview`), which writes nothing; what was found is shown, the lines
// that are not clear are asked about (ImportCheck), and only then does it go in, as one
// change that can be taken back.
//
// `list` is { name, format, data }; `readAs` how it is read, { preset, mapping, game } (see
// importBody); `read` what came of reading it like that: { as: readAs, preview, problem,
// again }, `again` where trying once more can help. `columns` is { mapping, game } while
// they are chosen by hand: what is picked so far.
function ImportPage({ active = true, offline = false, onChanged, showToast }) {
  const { t } = useT();
  const [here, pickGame] = useOneGame();
  const shownGames = useShownGames();
  const [text, setText] = useState('');
  const [list, setList] = useState(null);
  const [readAs, setReadAs] = useState(null);
  const [read, setRead] = useState(null);
  const [answers, setAnswers] = useState({});
  const [columns, setColumns] = useState(null);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState(null);
  const [done, setDone] = useState(null);
  const [visit, setVisit] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) { setWasActive(active); if (active) setVisit(n => n + 1); }

  // Another game from the menu: a list that names none is of that one now.
  const switches = useGameSwitches();
  const [seen, setSeen] = useState(switches);
  if (seen !== switches) {
    setSeen(switches);
    if (list && readAs.game !== here) setReadAs({ ...readAs, game: here });
  }

  const reading = !!list && read?.as !== readAs;
  const preview = list && read ? read.preview : null;
  const requests = useRef(null);
  if (!requests.current) requests.current = new LatestRequest();
  // Another way to read it that came to nothing: it is still read as it was, with why.
  const stay = (problem) => { setReadAs(read.as); setRead({ ...read, problem }); };
  const { arrived, failed } = useStableHandlers({
    arrived: (data) => {
      if (data.needs_mapping && preview && !preview.needs_mapping) { stay(t('importer.notThatWay')); return; }
      setRead({ as: readAs, preview: data });
      setColumns(null);
    },
    failed: (err) => {
      const problem = failureText(t, err, 'importer.errRead');
      if (preview && !preview.needs_mapping) stay(problem);
      else setRead({ as: readAs, preview, problem, again: !(err instanceof ApiError) || err.status >= 500 || err.status === 429 });
    },
  });
  useEffect(() => {
    const all = requests.current;
    if (!reading) return undefined;
    const { signal, isLatest } = all.begin();
    sendJson('/api/import', 'POST', importBody({ ...list, ...readAs }, { preview: true, suggest: true }), { signal }).then(
      ({ data }) => { if (isLatest()) arrived(data); },
      (err) => { if (isLatest() && !isAbortError(err)) failed(err); },
    );
    return () => all.cancel();
  }, [reading, list, readAs, arrived, failed]);

  // A file can be of another game than the app is in: what an app for one game wrote.
  const games = preview && !preview.needs_mapping ? gamesOf(preview) : [];
  const its = games.length === 1 && isGameEnabled(games[0]) ? games[0] : null;
  useAdoptGame(active, its, 'list');
  useEffect(() => { if (its && pickGame) pickGame(its); }, [its, pickGame]);

  const { data: locations } = useApi(list ? '/api/locations' : null, null, { deps: [visit] });

  const view = !list ? 'start' : reading ? 'reading' : columns || preview?.needs_mapping ? 'columns' : preview ? 'check' : 'problem';
  const head = useRef(null);
  const lastView = useRef(view);
  const arrive = useStableCallback(() => {
    if (!active) return;
    window.scrollTo(0, 0);
    // The button that led here is gone. (On the first view, the note about the last list
    // takes the focus, or the field.)
    if (view !== 'start') head.current.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (lastView.current !== view) arrive();
    lastView.current = view;
  }, [view, arrive]);

  const startOver = () => { setList(null); setRead(null); setAnswers({}); setColumns(null); setRefused(null); };
  const take = (next) => {
    const backup = next.format === 'json' ? fullBackup(next.data) : null;
    if (offline) { showToast(t('offline.writeBlocked')); return; }
    if (backup) { restoreBackup(backup, next.name, { t, showToast, done: onChanged }); return; }
    startOver();
    setDone(null);
    setReadAs({ preset: '', mapping: null, game: here });
    setList(next);
  };
  const ofGame = (game) => { pickGame?.(game); setReadAs({ ...readAs, game }); };
  // Those the server would not take are shown again, with why.
  const readColumns = (mapping, game) => { setColumns({ mapping, game }); setReadAs({ preset: '', mapping, game: mapping.game ? here : game }); };
  const showColumns = (choice) => { setColumns(choice); setRead({ ...read, problem: null }); };

  const save = async ({ name, text: lines, type }) => {
    try {
      await saveFile(new Blob([lines], { type }), name);
    } catch (err) {
      console.error(err);
      showToast(t('settings.errExportGeneric'), { error: true });
    }
  };
  const bringIn = async (how) => {
    setSending(true);
    setRefused(null);
    try {
      const { data } = await sendJson('/api/import', 'POST', importBody({ ...list, ...readAs }, { choices: importChoices(preview, answers), only_choices: true, ...how }));
      setDone({ ...data, left: leftOut(preview, answers).length, file: leftOutFile(preview, answers, list.name) });
      setText('');
      startOver();
      onChanged();
    } catch (err) {
      setRefused(failureText(t, err, 'apiError.importFailed'));
    }
    setSending(false);
  };
  const undo = async () => {
    setSending(true);
    const { ok, data } = await runUndo({ kind: 'history', batch: done.batch_id });
    setSending(false);
    if (!ok) { showToast(t('undo.failed'), { error: true }); return; }
    setDone({ undone: data.restored || 0 });
    onChanged();
  };

  if (DEMO) return <DemoNotice />;
  const nameless = view === 'check' && shownGames.length > 1 && namesNoGame(preview);
  const foreign = nameless && looksForeign(preview);
  return (
    <div className="add-page import-page">
      <div className="add-head">
        <div className="import-title">
          <h2 ref={head} tabIndex={-1}>{t(view === 'check' ? 'importer.checkTitle' : 'importer.pageTitle')}</h2>
          {view === 'check' ? <span>{t('importer.about', { file: list.name, count: cardsIn(preview) })}</span> : list && <span>{list.name}</span>}
        </div>
        {list && <button type="button" className="finder-link" disabled={sending} onClick={startOver}>{t('importer.startOver')}</button>}
      </div>

      {view === 'start' && (
        <>
          {done && <ImportDone done={done} busy={sending} onUndo={undo} onSave={() => save(done.file)} onSeeAll={() => navigate(routePath('collection'))} />}
          {pickGame && <GameChips value={here} onChange={pickGame} />}
          <ImportStart active={active && !done} game={here} text={text} onText={setText} onTake={take} />
        </>
      )}
      {view === 'reading' && <p className="add-hint import-reading" role="status"><span className="spinner finder-spinner" /> {t('importer.reading')}</p>}
      {view === 'problem' && (
        <section className="glass-panel add-panel">
          <p className="import-problem" role="alert">{read.problem}</p>
          {read.again && <button type="button" className="finder-link" onClick={() => setReadAs({ ...readAs })}>{t('finder.retry')}</button>}
        </section>
      )}
      {view === 'columns' && (
        <ColumnMapper headers={preview.headers || []} samples={preview.samples || []} columns={columns?.mapping || preview.columns} game={columns?.game || readAs.game} problem={read.problem} onRead={readColumns} onCancel={() => (preview.needs_mapping ? startOver() : showColumns(null))} />
      )}
      {view === 'check' && read.problem && <p className="import-problem" role="alert">{read.problem}</p>}
      {foreign && <p className="import-foreign">{t('importer.foreign', { game: gameLabel(readAs.game) })}</p>}
      {nameless && (pickGame || foreign) && <GameChips value={readAs.game} onChange={ofGame} />}
      {view === 'check' && (
        <ImportCheck
          preview={preview} readAs={readAs} answers={answers} game={here} locations={Array.isArray(locations) ? locations : []}
          busy={sending} problem={refused} disabled={offline} onAnswer={(more) => setAnswers(before => ({ ...before, ...more }))}
          onReadAs={(preset) => setReadAs({ ...readAs, preset, mapping: null })} onColumns={() => showColumns({ mapping: readAs.mapping, game: readAs.game })} onAgain={() => setReadAs({ ...readAs })}
          onSave={() => save(leftOutFile(preview, answers, list.name))} onBringIn={bringIn}
        />
      )}
    </div>
  );
}

// App draws on every toast, and what it passes here stays the same.
export default memo(ImportPage);
