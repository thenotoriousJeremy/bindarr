import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import CardImage from '../CardImage';
import GameChips from '../GameChips';
import SetPicker from '../SetPicker';
import OpenedCard from '../finder/OpenedCard';
import AddedList, { AddedTotal } from './AddedList';
import { useNumberRun } from './useNumberRun';
import { gapsFilled, numberIndex, readNumber, splitRun } from '../../utils/numberRun';
import { SUFFIX_NAMES, rapidSuffixHints } from '../../utils/rapidEntry';
import { MAX_COPIES } from '../../utils/addFlow';
import { adjustOwned } from '../../utils/setCompletion';
import { CONDITIONS, conditionLabel, getPrintings, printingLabel, printingShort } from '../../utils/cardOptions';
import { displayName, getLanguagesForGame, langLabel, langName } from '../../utils/languages';
import { codeOf } from '../../utils/setList';
import { failureText } from '../../utils/apiError';
import { formatCount, joinNames } from '../../utils/translate';
import { parseSetParam, setParam } from '../../utils/routes';
import { setTabParam, useTabParam } from '../../utils/router';
import { gameLabel, takesGame } from '../../utils/games';
import { useAdoptGame } from '../../utils/useAdoptGame';
import { useOneGame } from '../../utils/currentGame';
import { useApi } from '../../utils/useApi';
import { usePhone } from '../../utils/useMediaQuery';
import { useOwnSets } from '../../utils/useSetList';
import { useSetCards } from '../../utils/useSetCards';
import { useStableCallback } from '../../utils/useStableCallback';
import { useT } from '../../utils/i18n';

// The sets of these languages share their ids; the others have sets of their own.
const WEST = ['en', 'de', 'fr', 'es', 'it', 'pt'];

function Field({ label, children }) {
  return <label className="add-field"><span>{label}</span>{children}</label>;
}

// What the line holds so far: the last few cards it names, and how many more.
function Preview({ index, words, game, most }) {
  const { t } = useT();
  const read = words.slice(-most).map(word => readNumber(index, word, game));
  const more = words.length - read.length;
  return (
    <span className="run-preview">
      {more > 0 && <span>+{formatCount(more)}</span>}
      {read.map((one, i) => (one.cards ? (
        <span key={i}>
          <CardImage card={one.cards[0]} alt="" />
          {one.cards.length > 1 ? t('cards.nCards', { count: one.cards.length }) : displayName(one.cards[0])}
        </span>
      ) : <span key={i} className="run-preview-none">{one.typed}?</span>))}
    </span>
  );
}

// "Type a run of numbers": a set is picked, and then the numbers of a stack of its cards are
// typed, one after another or many to a line, to add them or to take them out. The set's
// cards are all here (GET /api/set-completion), so each number shows its card as it is
// typed. Which set it is stands in the address (/numbers/pokemon/sv03.5), as on the Sets
// page. `onChanged` tells the other pages; `onOpenSet` leads to the set's own.
function NumberRun({ active = true, offline = false, onChanged, onOpenSet, showToast, onShowCopy, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const phone = usePhone();
  const [here, pickGame] = useOneGame();
  const route = parseSetParam(useTabParam('numbers'));
  const game = route?.game || here;
  useAdoptGame(active, route?.game || null);
  useEffect(() => { if (route?.game && pickGame) pickGame(route.game); }, [route?.game, pickGame]);

  // Read again each time the page is come back to; in between it counts along itself.
  const [visit, setVisit] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) { setWasActive(active); if (active) setVisit(n => n + 1); }

  // Pokémon has another list of cards in each language, so there it is part of the set.
  const listed = game === 'pokemon';
  const [language, setLanguage] = useState('en');
  const lang = listed && route ? route.lang : language;
  const languages = getLanguagesForGame(game);
  const set = useMemo(() => (route ? { game: route.game, set: route.set, lang: listed ? route.lang : null } : null), [route?.game, route?.set, route?.lang, listed]); // eslint-disable-line react-hooks/exhaustive-deps -- its parts
  const { data, error, loading, refetch, mutate } = useSetCards(set, { active, trigger: visit });
  const [picked, setPicked] = useState(null);
  const setName = data?.set?.name || (picked && route && picked.id === route.set ? picked.name : codeOf(route?.set));
  const mine = useOwnSets(game, visit);

  const [taking, setTaking] = useState(false);
  const [condition, setCondition] = useState('Near Mint');
  const [finish, setFinish] = useState('');
  const [boxId, setBoxId] = useState('');
  const [text, setText] = useState('');
  const [letters, setLetters] = useState(false);
  const [opened, setOpened] = useState(null);
  const lineRef = useRef(null);
  const pickerRef = useRef(null);

  const { data: locations } = useApi('/api/locations', null, { deps: [visit] });
  const boxes = (Array.isArray(locations) ? locations : []).filter(l => takesGame(l, game));
  const box = boxes.find(l => String(l.id) === boxId) || null;

  const index = useMemo(() => (data ? numberIndex(data.cards) : null), [data]);
  const words = splitRun(text);

  // The cards the set was missing when it was first opened here, by set.
  const missing = useRef({});
  if (data && !missing.current[data.key]) missing.current[data.key] = new Set(data.cards.filter(c => !(c.owned > 0)).map(c => c.id));

  const count = useStableCallback((card, printing, by) => {
    if (data?.cards.some(c => c.id === card.id)) mutate(now => (now?.cards ? { ...now, cards: adjustOwned(now.cards, card.id, printing, by) } : now));
  });
  const run = useNumberRun({ onCount: count, onChanged });
  const rows = taking ? run.taken : run.added;
  const notes = run.notes.filter(n => n.out === taking);

  // Ready to type as soon as the page is open.
  const chosen = !!route;
  useEffect(() => { if (active) (chosen ? lineRef : pickerRef).current?.focus({ preventScroll: true }); }, [active, chosen]);

  const goTo = (next) => setTabParam('numbers', next, { replace: true });
  const pickSet = (s) => {
    setPicked(s);
    if (!listed) goTo(setParam({ game, set: s.id }));
    else { setLanguage(s.lang); goTo(setParam({ game, set: s.id, lang: s.lang })); }
    lineRef.current?.focus();
  };
  const changeLanguage = (code) => {
    setLanguage(code);
    if (listed && route) goTo(WEST.includes(code) && WEST.includes(route.lang) ? setParam({ ...route, lang: code }) : null);
  };
  const changeGame = (g) => { if (g === game) return; goTo(null); pickGame(g); setLanguage('en'); setFinish(''); setBoxId(''); };

  // One card of the set, for a number that was typed: `entry` as readNumber gave it.
  const put = (card, entry) => {
    const { typed, quantity } = entry;
    if (taking) { run.take({ typed, card, printing: entry.printing || finish || null, quantity }); return; }
    const copy = { printing: entry.printing || finish || null, condition, language: langName(lang) };
    run.add({ typed, card: { ...card, game }, copy, quantity, box: box && { id: box.id, name: box.name } });
  };
  const why = ({ number, typed, problem, last, suffix }) => {
    if (problem === 'quantity') return t('run.badCount', { max: MAX_COPIES });
    if (problem === 'finish') return t('addFlow.rapidNoFinish', { entry: typed, game: gameLabel(game), finish: t(`printing.${SUFFIX_NAMES[suffix]}`) });
    return last ? t('run.notInSetEnds', { number, set: setName, last }) : t('run.notInSet', { number, set: setName });
  };
  const enter = () => {
    if (!words.length) return;
    if (offline) { showToast(t('offline.writeBlocked')); return; }
    if (!index) { if (!chosen) pickerRef.current?.focus(); return; }
    setText('');
    for (const word of words) {
      const entry = readNumber(index, word, game);
      if (entry.problem) run.note({ typed: entry.typed, text: why(entry), out: taking });
      else if (entry.cards.length > 1) run.note({ typed: entry.typed, cards: entry.cards, entry, out: taking });
      else put(entry.cards[0], entry);
    }
  };
  // A finish's letter, or a space, from a button: a phone's number pad has neither.
  const type = (what) => { setText(before => before.trimEnd() + what); lineRef.current?.focus(); };
  const changePad = () => { setLetters(on => !on); lineRef.current?.blur(); setTimeout(() => lineRef.current?.focus(), 0); };

  const owned = data ? data.cards.filter(c => c.owned > 0).length : 0;
  const total = data ? data.cards.length : 0;
  const gaps = data && !taking ? gapsFilled(run.added, missing.current[data.key]) : [];
  const finishes = getPrintings(game);
  const hints = rapidSuffixHints(game, (p) => finishes.find(f => f.value === p)?.label);

  const choices = (
    <>
      {!taking && (
        <Field label={t('card.condition')}>
          <select className="select-control" value={condition} onChange={(e) => setCondition(e.target.value)}>
            {CONDITIONS.map(c => <option key={c} value={c}>{conditionLabel(t, c)}</option>)}
          </select>
        </Field>
      )}
      {finishes.length > 1 && (
        <Field label={t('find.col.finish')}>
          <select className="select-control" value={finish} onChange={(e) => setFinish(e.target.value)}>
            <option value="">{t(taking ? 'run.anyFinish' : 'run.usualFinish')}</option>
            {finishes.map(p => <option key={p.value} value={p.value}>{printingLabel(t, p.value, game)}</option>)}
          </select>
        </Field>
      )}
      {languages.length > 1 && (listed || !taking) && (
        <Field label={t('card.language')}>
          <select className="select-control" value={lang} onChange={(e) => changeLanguage(e.target.value)}>
            {languages.map(l => <option key={l.code} value={l.code}>{langLabel(l.code)}</option>)}
          </select>
        </Field>
      )}
      {!taking && (
        <Field label={t('add.where')}>
          <select className="select-control" value={box ? boxId : ''} onChange={(e) => setBoxId(e.target.value)}>
            <option value="">{t('cards.unsorted')}</option>
            {boxes.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
      )}
    </>
  );
  const chosenText = [
    !taking && conditionLabel(t, condition), finishes.length > 1 && (finish ? printingLabel(t, finish, game) : taking && t('run.anyFinish')),
    languages.length > 1 && (listed || !taking) && langLabel(lang), !taking && (box ? box.name : t('cards.unsorted')),
  ].filter(Boolean).join(' · ');

  return (
    <div className="add-page run-page">
      <div className="add-head">
        <h2>{t('addMenu.rapid')}</h2>
        <div className="add-switch" role="group" aria-label={t('run.addOrTake')}>
          {[false, true].map(out => (
            <button key={String(out)} type="button" className="finder-chip" aria-pressed={taking === out} onClick={() => { setTaking(out); setFinish(''); lineRef.current?.focus(); }}>{t(out ? 'common.remove' : 'common.add')}</button>
          ))}
        </div>
      </div>
      {pickGame && <GameChips value={game} onChange={changeGame} />}

      <div className="glass-panel add-form">
        <div className="add-fields">
          {/* No label around it: its list is part of it, and a click there would count as one on the field. */}
          <div className="add-field">
            <div className="add-panel-head">
              <label htmlFor="run-set">{t('panel.set')}</label>
              {phone && data && <span className="added-total">{t('finder.ofTotal', { n: owned, total })}</span>}
            </div>
            <SetPicker key={game} id="run-set" game={game} lang={listed ? lang : 'en'} mine={mine} chosen={setName} active={active} onPick={pickSet} inputRef={pickerRef} />
          </div>
          {phone ? <details className="add-more"><summary>{chosenText}</summary>{choices}</details> : choices}
        </div>
        {/* Only the numbers are a form: Enter in the set's field is not meant for them. */}
        <form className="add-field" onSubmit={(e) => { e.preventDefault(); enter(); }}>
          <label htmlFor="run-line">{t('run.numbers')}</label>
          <div className="run-line">
            <input
              ref={lineRef} id="run-line" type="text" className="input-control" inputMode={phone && !letters ? 'numeric' : 'text'} enterKeyHint="done"
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} maxLength={2000}
              value={text} onChange={(e) => setText(e.target.value)}
            />
            {phone && <button type="button" className="finder-chip" onClick={changePad} aria-label={t(letters ? 'run.padNumbers' : 'run.padLetters')}>{letters ? '123' : 'ABC'}</button>}
            {phone && <button type="submit" className="btn btn-primary" disabled={!words.length}>{t(taking ? 'common.remove' : 'common.add')}</button>}
          </div>
        </form>
        <div className="run-under">
          {phone ? (
            <span className="run-hints">
              {hints.map(h => <button key={h.letter} type="button" className="finder-chip" disabled={!text.trim()} onClick={() => type(h.letter)}><b>{h.letter}</b> {printingShort(t, h.printing, game)}</button>)}
              <button type="button" className="finder-chip" disabled={!text.trim()} aria-label={t('run.nextNumber')} onClick={() => type(' ')}>{t('common.next')}</button>
            </span>
          ) : (
            <span className="run-hints">
              {hints.map(h => <span key={h.letter}><b>{h.letter}</b> {printingShort(t, h.printing, game)}</span>)}
              <span><b>x3</b> {t('run.three')}</span>
            </span>
          )}
          {index && words.length > 0 ? <Preview index={index} words={words} game={game} most={phone ? 2 : 3} />
            : loading ? <span className="run-preview"><span className="spinner finder-spinner" /> {t('sets.loadingSet')}</span>
              : error ? <span className="run-preview finder-note--bad">{failureText(t, error, 'sets.errLoad')} <button type="button" className="finder-link" onClick={refetch}>{t('common.retry')}</button></span>
                : !chosen && words.length > 0 && <span className="run-preview">{t('run.setFirst')}</span>}
        </div>
      </div>

      <div className="add-columns">
        <section className="glass-panel add-panel" aria-label={t(taking ? 'run.taken' : 'run.added')}>
          <div className="add-panel-head">
            <h3>{t(taking ? 'run.taken' : 'run.added')}</h3>
            <span role="status" className="add-waiting">
              {run.waiting > 0 ? <><span className="spinner finder-spinner" /> {t('run.waiting', { count: run.waiting })}</> : <AddedTotal rows={rows} values={run.values} />}
            </span>
          </div>
          {notes.map(n => (
            <div key={n.id} className={`run-note${n.cards ? '' : ' run-note--bad'}`} role={n.cards ? 'group' : 'alert'}>
              {!n.cards && <CircleAlert size={18} aria-hidden="true" />}
              <p>{n.cards ? t('run.whichOne', { number: n.typed }) : <><b>{n.typed}</b> {n.text}</>}</p>
              <button type="button" className="finder-link" onClick={() => run.dismiss(n.id)}>{t(n.cards ? 'run.noneOfThem' : 'common.dismiss')}</button>
              {n.cards && (
                <ul>
                  {n.cards.map(card => (
                    <li key={card.id}>
                      <button type="button" onClick={() => { run.dismiss(n.id); put(card, n.entry); lineRef.current?.focus(); }}>
                        <CardImage card={card} alt="" />
                        <span>{displayName(card)}</span>
                        <small>#{card.number}{card.rarity ? `, ${card.rarity}` : ''}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {rows.length > 0 ? (
            <AddedList
              rows={rows} values={run.values} numbers disabled={offline}
              {...(taking ? { less: 'run.putBack', more: 'run.takeMore', onLess: run.putBack, onMore: run.takeMore } : { onLess: run.addLess, onMore: run.addMore, onOpen: setOpened })}
            />
          ) : <p className="add-hint">{t(taking ? 'run.howToTake' : phone ? 'run.howToTap' : 'run.howTo')}</p>}
        </section>

        {data && (
          <section className="glass-panel add-panel" aria-label={setName}>
            <div className="add-panel-head">
              <h3><button type="button" className="finder-link" onClick={() => onOpenSet({ setId: route.set, game: route.game, lang: data.lang })}>{setName}</button></h3>
              <span>{t('finder.ofTotal', { n: owned, total })}</span>
            </div>
            <div className="add-bar" aria-hidden="true"><span style={{ width: `${total ? (100 * owned) / total : 0}%` }} /></div>
            {gaps.length > 0 && <p className="add-hint">{t('run.gaps', { count: gaps.length, names: joinNames([...new Set(gaps.map(displayName))]) })}</p>}
          </section>
        )}
      </div>

      <OpenedCard
        what={opened && { entries: opened.ids }} onClose={() => { setOpened(null); lineRef.current?.focus({ preventScroll: true }); }} showToast={showToast}
        onChanged={() => { run.reread(opened); onChanged(); }}
        onShowCopy={(card) => { setOpened(null); onShowCopy(card); }} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade}
      />
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(NumberRun);
