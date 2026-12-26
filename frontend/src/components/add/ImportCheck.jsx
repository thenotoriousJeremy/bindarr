import { useState } from 'react';
import { CircleAlert, CircleCheck, Copy, TriangleAlert } from 'lucide-react';
import ImportAsks from './ImportAsks';
import CardImage from '../CardImage';
import WhichCard from '../scanner/WhichCard';
import { IMPORT_APPS, appName, gamesOf, guessesFor, leftOut, lineOf, tally } from '../../utils/collectionImport';
import { GAMES, gameLabel, isGameEnabled, takesGame } from '../../utils/games';
import { conditionLabel, printingLabel, printingShort } from '../../utils/cardOptions';
import { fillParts, formatCount, joinNames } from '../../utils/translate';
import { langCode, langLabel } from '../../utils/languages';
import { useT } from '../../utils/i18n';

const NONE = [];
const ROWS = 100;
const isKnown = (game) => GAMES.some(g => g.value === game);

// "205 cards found", with its number set large.
const Tile = ({ Icon, kind, count, text }) => (
  <li className={`glass-panel import-tile import-tile--${kind}`}>
    <Icon size={26} aria-hidden="true" />
    <span>{fillParts(text, { n: <b key="n">{formatCount(count)}</b> })}</span>
  </li>
);

// What is inside is drawn once it is opened: it can be hundreds of rows.
function Fold({ title, children }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="glass-panel add-more import-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && children()}
    </details>
  );
}

// The rows that say exactly which card they are, as they go in.
function Rows({ rows, total, places }) {
  const { t } = useT();
  const [shown, setShown] = useState(ROWS);
  const about = (m) => [
    m.wishlist ? t('wishlist.defaultName') : m.printing && printingShort(t, m.printing, m.game), !m.wishlist && m.condition && conditionLabel(t, m.condition), langLabel(m.language),
    m.grader && `${m.grader} ${m.grade ?? ''}`.trim(), m.trade > 0 && t('importer.forTrade', { count: m.trade }),
    ...m.flags.map(f => t(`copyFlag.${f}`)), m.favorite && t('panel.favorite'), ...m.tags, places && m.place,
  ].filter(Boolean).join(' · ');
  const more = Math.min(ROWS, rows.length - shown);
  return (
    <>
      <ul className="import-rows">
        {rows.slice(0, shown).map(m => (
          <li key={`${m.row}-${m.key}`}>
            <b>{formatCount(m.quantity)}</b>
            <CardImage card={m} alt="" loading="lazy" />
            <span className="import-name"><b>{m.name}</b><small>{[m.set_name || m.set, m.number && `#${m.number}`].filter(Boolean).join(' · ')}</small></span>
            <span className="import-about">{about(m)}</span>
          </li>
        ))}
      </ul>
      {more > 0 ? <button type="button" className="finder-link import-more" onClick={() => setShown(shown + ROWS)}>{t('sets.more', { count: more })}</button>
        : total > rows.length && <p className="add-hint">{t('importer.moreRows', { count: total - rows.length })}</p>}
    </>
  );
}

// What else was understood of the file: that its foils are, say.
function factsOf(t, { games: copies, finishes, flags, graded, tags }, games) {
  const names = (news) => tags.filter(tag => tag.new === news).map(tag => tag.name);
  const [added, known] = [names(true), names(false)];
  const several = (key, count) => count > 0 && t(key, { count });
  return [
    ...(games.length > 1 ? Object.entries(copies).map(([game, n]) => `${gameLabel(game, true)} ${formatCount(n)}`) : []),
    ...Object.entries(finishes).map(([printing, n]) => printing !== 'Normal' && `${printingLabel(t, printing, games.length > 1 ? undefined : games[0])} ${formatCount(n)}`),
    ...['signed', 'altered', 'misprint', 'proxy'].map(f => flags[f] > 0 && `${t(`copyFlag.${f}`)} ${formatCount(flags[f])}`),
    several('importer.forTrade', flags.for_trade), several('importer.favorites', flags.favorite), several('importer.graded', graded),
    added.length > 0 && t('importer.tagsNew', { names: added.join(', '), count: added.length }),
    known.length > 0 && t('importer.tagsExisting', { names: known.join(', '), count: known.length }),
  ].filter(Boolean).join(' · ');
}

// What a list holds, before any of it goes in: how much was found, the lines that need an
// answer, and where the cards go. `preview` is POST /api/import's with `suggest`, `answers`
// what was said to its lines so far (utils/collectionImport.js).
//
// onAnswer({ key: card | null | undefined }) adds to the answers; onReadAs(preset) and
// onColumns read the file another way, onAgain the same way once more; onBringIn({ place,
// make_places, skip_existing }) sends it.
export default function ImportCheck({ preview, readAs, answers, game, locations, busy, problem, disabled, onAnswer, onReadAs, onColumns, onAgain, onSave, onBringIn }) {
  const { t } = useT();
  const { asks, summary, places, matched, cert_conflicts: slabs } = preview;
  const [place, setPlace] = useState(places.length ? 'file' : '');
  const [make, setMake] = useState(true);
  const [skip, setSkip] = useState(true);
  const [other, setOther] = useState(null);
  const [changing, setChanging] = useState(false);

  const sum = tally(preview, answers);
  const found = sum.found + sum.wanted;
  const count = found + (skip ? 0 : sum.here);
  const open = asks.filter(ask => !ask.taken);
  const taken = asks.filter(ask => ask.taken);
  const guessed = open.filter(ask => answers[ask.key] === undefined && ask.candidates.length);
  const outside = leftOut(preview, answers).length;
  const exact = matched.filter(m => !m.by_name);
  const games = gamesOf(preview).filter(isKnown);
  const boxes = locations.filter(l => games.every(g => takesGame(l, g)));
  const missing = places.filter(p => p.id === null).map(p => p.name);
  const named = joinNames(missing.length > 4 ? [...missing.slice(0, 3), '…'] : missing);

  const yes = (ask, card, sure) => onAnswer({ [ask.key]: !sure ? card : ask.taken ? null : undefined });
  const yesToAll = () => onAnswer(Object.fromEntries(guessed.map(ask => [ask.key, guessesFor(ask)[0]])));
  const settle = (card) => { onAnswer({ [other.key]: card }); setOther(null); };

  const facts = factsOf(t, summary, games);
  const notes = [
    ['toWishlist', sum.wanted], ['certConflicts', summary.cert_conflicts], ['skippedZero', summary.skipped_zero], ['clamped', summary.clamped],
    ['undated', summary.undated], ['finishAdjusted', summary.finish_adjusted],
  ].filter(([, n]) => n > 0).map(([key, n]) => t(`importer.${key}`, { count: n }));
  for (const g of Object.keys(summary.games)) if (!isGameEnabled(g)) notes.push(t('importer.gameOff', { count: summary.games[g], game: gameLabel(g) }));

  return (
    <>
      {preview.kind === 'csv' && (
        <div className="import-as">
          {!changing ? (
            <>
              <span>{readAs.mapping ? t('importer.asColumns') : appName(preview.preset) ? t('importer.asApp', { app: appName(preview.preset) }) : t('importer.asNames')}</span>
              <button type="button" className="finder-link" onClick={() => setChanging(true)}>{t('importer.change')}</button>
            </>
          ) : (
            <>
              <label>
                <span>{t('importer.readAs')}</span>
                <select className="select-control" value={readAs.mapping ? 'mapped' : readAs.preset} onChange={(e) => onReadAs(e.target.value)}>
                  {readAs.mapping && <option value="mapped" disabled>{t('importer.readAsMapped')}</option>}
                  <option value="">{preview.detected ? t('importer.detected', { app: appName(preview.detected) }) : t('importer.byColumnNames')}</option>
                  {IMPORT_APPS.filter(app => app.id !== preview.detected).map(app => <option key={app.id} value={app.id}>{app.name}</option>)}
                  {preview.detected && <option value="generic">{t('importer.byColumnNames')}</option>}
                </select>
              </label>
              <button type="button" className="finder-link" onClick={onColumns}>{t('importer.chooseColumns')}</button>
            </>
          )}
        </div>
      )}

      <ul className="import-tiles">
        {(found > 0 || open.length > 0 || !sum.here) && <Tile Icon={found ? CircleCheck : CircleAlert} kind={found ? 'found' : 'look'} count={found} text={t('importer.found', { count: found })} />}
        {open.length > 0 && <Tile Icon={sum.look ? CircleAlert : CircleCheck} kind={sum.look ? 'look' : 'found'} count={sum.look} text={t('importer.needLook', { count: sum.look })} />}
        {summary.here > 0 && <Tile Icon={Copy} kind="here" count={sum.here} text={t('importer.alreadyHere', { count: sum.here })} />}
      </ul>
      {facts && <p className="import-facts">{t('importer.facts', { list: facts })}</p>}
      {notes.length > 0 && (
        <div className="import-notes" role="note">
          <TriangleAlert size={18} aria-hidden="true" />
          <ul>{notes.map(note => <li key={note}>{note}</li>)}</ul>
        </div>
      )}

      {open.length > 0 && (
        <section className="glass-panel import-list">
          <ImportAsks asks={open} answers={answers} label={t('importer.needLook', { count: open.length, n: open.length })} onYes={yes} onOther={setOther} disabled={busy} />
          <div className="import-foot">
            <p>
              {outside > 0 && <>{t('importer.unanswered')} <button type="button" className="finder-link" onClick={onSave}>{t('importer.saveThem')}</button></>}
              {asks.some(ask => ask.off === 'failed') && <> {t('importer.sourceDown')} <button type="button" className="finder-link" disabled={busy} onClick={onAgain}>{t('common.retry')}</button></>}
            </p>
            {guessed.length > 1 && <button type="button" className="btn btn-secondary" disabled={busy} onClick={yesToAll}>{t('importer.yesToAll', { count: guessed.length })}</button>}
          </div>
        </section>
      )}
      {taken.length > 0 && (
        <Fold title={t('importer.taken', { count: taken.length })}>
          {() => <ImportAsks asks={taken} answers={answers} label={t('importer.taken', { count: taken.length })} guess="importer.col.taken" onYes={yes} onOther={setOther} disabled={busy} />}
        </Fold>
      )}
      {exact.length > 0 && (
        <Fold title={t('importer.exact', { count: summary.copies + summary.wishlist - summary.by_name })}>
          {() => <Rows rows={exact} total={exact.length + preview.matched_total - matched.length} places={place === 'file'} />}
        </Fold>
      )}
      {slabs.length > 0 && (
        <Fold title={t('importer.certTitle')}>
          {() => (
            <ul className="import-slabs">
              {slabs.map(c => (
                <li key={`${c.row}-${c.cert}`}>
                  {c.held_by !== null ? t('importer.certHeld', { row: String(c.row), grader: c.grader, cert: String(c.cert), name: c.held_by || c.name })
                    : t('importer.certEarlier', { row: String(c.row), grader: c.grader, cert: String(c.cert), earlier: String(c.earlier_row) })}
                </li>
              ))}
            </ul>
          )}
        </Fold>
      )}

      <div className="import-end">
        <label className="add-field">
          <span>{t('add.where')}</span>
          <select className="select-control" value={place} onChange={(e) => setPlace(e.target.value)} disabled={busy}>
            {places.length > 0 && <option value="file">{t('importer.whereFile')}</option>}
            <option value="">{t('cards.unsorted')}</option>
            {boxes.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <div className="import-ticks">
          {place === 'file' && missing.length > 0 && (
            <label className="find-choice"><input type="checkbox" checked={make} onChange={(e) => setMake(e.target.checked)} disabled={busy} /> <span>{t('importer.makePlaces', { count: missing.length, names: named })}</span></label>
          )}
          {sum.here > 0 && (
            <label className="find-choice"><input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} disabled={busy} /> <span>{t('importer.skipHere', { count: sum.here })}</span></label>
          )}
        </div>
        <button type="button" className="btn btn-primary" disabled={!count || busy || disabled} onClick={() => onBringIn({ place: place || null, make_places: make, skip_existing: skip })}>
          {busy && <span className="spinner finder-spinner" />} {t(busy ? 'importer.importing' : 'importer.bringIn', { count })}
        </button>
      </div>
      {problem && <p className="import-problem" role="alert">{problem}</p>}

      {other && (
        <WhichCard
          what={{
            cards: guessesFor(other), rest: NONE, photo: null, game: isKnown(other.game) ? other.game : game, lang: langCode(other.language) || 'en', unknown: false,
            closest: t('importer.closestTo', { line: lineOf(other) }), text: other.candidates.length ? '' : other.name || other.number,
          }}
          typing={!other.candidates.length} camera={false} onPick={settle} onNone={() => settle(null)} onClose={() => setOther(null)}
        />
      )}
    </>
  );
}
