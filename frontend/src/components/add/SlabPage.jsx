import { memo, useEffect, useRef, useState } from 'react';
import { Camera, Hash, Search } from 'lucide-react';
import AddedList, { AddedTotal } from './AddedList';
import DemoNotice from './DemoNotice';
import LabelScanner from './LabelScanner';
import SlabCard from './SlabCard';
import { useAdding } from './useAdding';
import GameChips from '../GameChips';
import OpenedCard from '../finder/OpenedCard';
import WhichCard from '../scanner/WhichCard';
import WhichList from '../scanner/WhichList';
import { GRADING, certNumber, labelText, readCode, slabName } from '../../utils/slab';
import { addedUndo, undoToast } from '../../utils/undo';
import { canPriceSlab } from '../../utils/valueFetch';
import { celebrate } from '../../utils/celebrate';
import { displayName, langCode } from '../../utils/languages';
import { failureText } from '../../utils/apiError';
import { gameLabel, hasFeature, isGameEnabled, takesGame } from '../../utils/games';
import { goToSection } from '../../utils/router';
import { LatestRequest, fetchJson, isAbortError, sendJson } from '../../utils/request';
import { loadStoredUser } from '../../utils/storedUser';
import { useAdoptGame } from '../../utils/useAdoptGame';
import { useApi } from '../../utils/useApi';
import { useOneGame } from '../../utils/currentGame';
import { usePhone } from '../../utils/useMediaQuery';
import { useStableCallback } from '../../utils/useStableCallback';
import { useT } from '../../utils/i18n';

const DEMO = !!import.meta.env?.VITE_DEMO;
// A browser that reads codes by itself: Chrome on a phone or a Mac.
const canReadLabels = () => typeof window !== 'undefined' && 'BarcodeDetector' in window;

// "A graded slab": by the number on its label, which PSA says what it is of (GET
// /api/collection/cert), or by finding the card and saying how it was graded. The label
// names a card and not always a printing, so nothing goes in before it is shown here.
//
// `slab` is what is on the right:
//   { asking }                                          PSA is being asked
//   { problem, code }                                   why there is nothing
//   { cert, game, language, cards, card, held, ... }    PSA's answer; `card` null while the
//                                                       printing still has to be picked
//   { cert: null, game, language, cards: [], card }     a card found by hand
function SlabPage({ active = true, offline = false, onChanged, showToast, onShowCopy, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const phone = usePhone();
  const [here, pickGame] = useOneGame('grading');
  const [grader, setGrader] = useState('PSA');
  const [text, setText] = useState('');
  const [slab, setSlab] = useState(null);
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [boxId, setBoxId] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(null);
  const [opened, setOpened] = useState(null);
  const field = useRef(null);
  const number = certNumber(grader, text);

  // A label can be of another game than the app is in.
  const its = slab?.game && isGameEnabled(slab.game) ? slab.game : null;
  const game = its || here;
  useAdoptGame(active, its);
  useEffect(() => { if (its && pickGame) pickGame(its); }, [its, pickGame]);

  const [visit, setVisit] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) { setWasActive(active); if (active) setVisit(n => n + 1); }
  const { data: locations } = useApi(DEMO ? null : '/api/locations', null, { deps: [visit] });
  const boxes = (Array.isArray(locations) ? locations : []).filter(l => takesGame(l, game));
  const box = boxes.find(l => String(l.id) === boxId) || null;
  const user = loadStoredUser();

  // A phone's keyboard would hide what the page is about, so there it waits for a tap.
  const toField = useStableCallback(() => { if (!phone) field.current?.focus({ preventScroll: true }); });
  useEffect(() => { if (active) toField(); }, [active, toField]);

  const requests = useRef(null);
  if (!requests.current) requests.current = new LatestRequest();
  useEffect(() => { const all = requests.current; return () => all.cancel(); }, []);
  const show = (next) => { requests.current.cancel(); setRefused(null); setSlab(next); };
  const lookUp = async (digits) => {
    show({ asking: true });
    const { signal, isLatest } = requests.current.begin();
    try {
      const { data } = await fetchJson(`/api/collection/cert/${digits}`, { signal });
      if (!isLatest()) return;
      const cards = data.candidates || [];
      setSlab({ ...data, cards, card: cards.find(card => card.id === data.best) || null });
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      setSlab({ problem: failureText(t, err, 'slab.errLookup'), code: err.body?.code });
    }
  };

  // On a phone the answer is further down than the question.
  const panel = useRef(null);
  const answered = slab?.asking ? null : slab;
  useEffect(() => { if (phone && answered) panel.current.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [phone, answered]);

  const adding = useAdding({
    onChanged,
    onFailed: (err, about, key) => {
      const why = failureText(t, err, key);
      setBusy(false);
      if (about.slab) setRefused(why); else showToast(why);
    },
  });
  const add = (card, copy, into) => {
    if (offline) { showToast(t('offline.writeBlocked')); return; }
    setBusy(true);
    setRefused(null);
    adding.add({ slab: true, card, copy, box: into && { id: into.id, name: into.name } }, ({ ids, data }) => {
      const name = displayName(card);
      const missed = into && data.rule_rejected ? 'run.namedNotTaken' : into && data.unplaced ? 'run.namedNoRoom' : null;
      showToast(missed ? t(missed, { name, place: into.name, count: 1 }) : t('slab.added', { slab: slabName(copy.grader, copy.grade), name }),
        undoToast(addedUndo(ids), { showToast, t, onDone: () => adding.lost(ids) }));
      celebrate(card);
      setBusy(false);
      setText('');
      show(null);
      toField();
      if (phone) window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  };

  const submit = (e) => {
    e.preventDefault();
    if (grader !== 'PSA') setPicking(true);
    else if (number) lookUp(number);
  };
  // The address in a label's code can be pasted as well: it says who graded the card.
  const type = (e) => {
    const code = /[/.]/.test(e.target.value) ? readCode(e.target.value) : null;
    if (code?.grader) take(code); else setText(e.target.value);
  };
  const changeGrader = (next) => { setGrader(next); if (slab?.cert || !slab?.card) show(null); };
  const take = (code) => {
    const by = code.grader || grader;
    setScanning(false);
    setText(code.number);
    if (by !== grader) changeGrader(by);
    if (by === 'PSA') lookUp(certNumber(by, code.number)); else if (!slab?.card) setPicking(true);
  };
  const pick = (card) => {
    setPicking(false);
    setRefused(null);
    // The label's facts stay with the card picked for it.
    setSlab(before => (before?.cert ? { ...before, card } : { cert: null, game: card.game, language: card.language, cards: [], card }));
  };
  const wrong = () => { if (slab.cards.length > 1) setSlab({ ...slab, card: null }); else setPicking(true); };

  // What a slab sells for comes from a service of the owner's choosing, one card at a time.
  const [pricing, setPricing] = useState(null);
  const price = async (row) => {
    setPricing(row.key);
    try {
      const { data } = await sendJson(`/api/collection/${row.ids[0]}/market-value/fetch`, 'POST');
      adding.learn(row.ids);
      showToast(t('inspector.valueFetched', { basis: data.basis }));
      onChanged();
    } catch (err) {
      showToast(failureText(t, err, 'inspector.errFetchValue'), { error: true });
    }
    setPricing(null);
  };
  const beside = (row) => canPriceSlab({ ...row.copy, game: row.card.game }, user) && (
    <button type="button" className="finder-link" disabled={offline || pricing !== null} onClick={() => price(row)}>{t(pricing === row.key ? 'slab.asking' : 'dash.value')}</button>
  );
  const unpriced = adding.rows.some(row => hasFeature(row.card.game, 'gradedPrices')) && !adding.rows.some(row => canPriceSlab({ ...row.copy, game: row.card.game, grade: 1 }, user));

  const byHand = (what = 'slab.byHand') => <button type="button" className="finder-link" onClick={() => setPicking(true)}>{t(what)}</button>;
  const toKeys = <button type="button" className="finder-link" onClick={() => goToSection('settings', 'keys')}>{t('slab.toKeys')}</button>;
  const { cert, card, cards = [] } = slab || {};

  if (DEMO) return <DemoNotice />;
  return (
    <div className="add-page slab-page">
      <div className="add-head"><h2>{t('slab.title')}</h2></div>
      {pickGame && <GameChips feature="grading" value={game} onChange={(g) => { pickGame(g); show(null); }} />}

      <div className="add-columns">
        <form className="glass-panel add-panel slab-ask" onSubmit={submit}>
          <div className="add-field" role="group" aria-labelledby="slab-by">
            <span id="slab-by">{t('slab.gradedBy')}</span>
            <div className="add-switch">
              {GRADING.map(g => <button key={g} type="button" className="finder-chip" aria-pressed={grader === g} onClick={() => changeGrader(g)}>{g}</button>)}
            </div>
          </div>
          <label className="add-field">
            <span>{t('card.certNumber')}</span>
            <span className="slab-number">
              <Hash size={18} aria-hidden="true" />
              <input
                ref={field} type="text" className="input-control" inputMode={grader === 'TAG' ? 'text' : 'numeric'} enterKeyHint={grader === 'PSA' ? 'search' : 'next'}
                autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} maxLength={300} value={text} onChange={type}
              />
            </span>
          </label>
          {/* Once a card is there, adding it is what comes next. */}
          <button type="submit" className={`btn ${card ? 'btn-secondary' : 'btn-primary'}`} disabled={grader === 'PSA' && (!number || !!slab?.asking)}>
            <Search size={18} aria-hidden="true" /> {t(grader === 'PSA' ? 'slab.lookUp' : 'deck.findCard')}
          </button>
          {canReadLabels() && <button type="button" className="btn btn-secondary" onClick={() => setScanning(true)}><Camera size={18} aria-hidden="true" /> {t('slab.scan')}</button>}
          {phone && slab ? null : grader !== 'PSA' ? <p className="add-hint">{t('slab.keptOnly', { grader })}</p> : (
            <>
              {!user?.has_psa_api_token && <p className="add-hint">{t('slab.needsKey')} {toKeys}</p>}
              <p className="add-hint">{t('slab.noNumber')} {byHand()}</p>
            </>
          )}
        </form>

        {(slab || !phone) && <section ref={panel} className="glass-panel add-panel slab-panel" aria-label={t('slab.yours')}>
          {!slab && <p className="add-hint">{t('slab.start')}</p>}
          {slab?.asking && <p className="add-hint" role="status"><span className="spinner finder-spinner" /> {t('slab.asking')}</p>}
          {slab?.problem && (
            <>
              <p className="slab-problem" role="alert">{slab.problem} {/^psa_(no_key|key_refused)$/.test(slab.code || '') && toKeys}</p>
              <p className="add-hint">{byHand()}</p>
            </>
          )}
          {slab?.held && (
            <p className="slab-held">{t('slab.held')} <button type="button" className="finder-link" onClick={() => setOpened({ ids: [slab.held] })}>{t('common.view')}</button></p>
          )}
          {cert && !card && (
            <>
              <h3>{t(cards.length ? 'slab.pickPrinting' : 'scan.whichCard')}</h3>
              <p className="slab-says">{[slabName(cert.grader, cert.grade), labelText(cert)].join(' · ')}</p>
              {cards.length > 0 ? <WhichList cards={cards} game={slab.game} onPick={pick} /> : (
                <p className="add-hint">{!slab.game ? t('slab.notAGame') : !its ? t('slab.gameOff', { game: gameLabel(slab.game) }) : t(slab.unanswered ? 'slab.noAnswer' : 'slab.noMatch')}</p>
              )}
              {its && <p className="add-hint">{byHand('deck.findCard')}</p>}
            </>
          )}
          {card && (
            <SlabCard
              key={`${card.id}|${cert?.cert_number || ''}`} card={card} cert={cert} grader={cert?.grader || grader} number={cert?.cert_number || number} language={slab.language}
              boxes={boxes} box={box} onBox={setBoxId} problem={refused} busy={busy} held={!!slab.held} disabled={offline} onAdd={add} onWrong={wrong}
            />
          )}
        </section>}
      </div>

      {adding.rows.length > 0 && (
        <section className="glass-panel add-panel" aria-label={t('slab.list')}>
          <div className="add-panel-head">
            <h3>{t('slab.list')}</h3>
            <AddedTotal rows={adding.rows} values={adding.values} />
          </div>
          <AddedList rows={adding.rows} values={adding.values} onLess={adding.addLess} onOpen={(row) => setOpened({ row, ids: row.ids })} beside={beside} disabled={offline} />
          {unpriced && <p className="add-hint">{t('slab.priceKey')} {toKeys}</p>}
        </section>
      )}

      {picking && (
        <WhichCard
          what={{ cards: [], rest: [], photo: null, game, lang: langCode(slab?.language) || 'en', unknown: false }} typing camera={false}
          onPick={pick} onClose={() => setPicking(false)}
        />
      )}
      {scanning && <LabelScanner onRead={take} onClose={() => setScanning(false)} showToast={showToast} />}
      <OpenedCard
        what={opened && { entries: opened.ids }} onClose={() => { setOpened(null); toField(); }} showToast={showToast}
        onChanged={() => { if (opened.row) adding.reread(opened.row); onChanged(); }}
        onShowCopy={(one) => { setOpened(null); onShowCopy(one); }} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade}
      />
    </div>
  );
}

// App draws on every toast, and what it passes here stays the same.
export default memo(SlabPage);
