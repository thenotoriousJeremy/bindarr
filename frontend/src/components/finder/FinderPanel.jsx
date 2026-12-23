import { ArrowLeft, ArrowRight, Check, CloudOff, PenLine, ScanLine, Undo2, X } from 'lucide-react';
import FinderRow from './FinderRow';
import { chipText, examplesFor, foundNothing, withoutChip, withoutName } from '../../utils/finder';
import { syntaxErrorText } from '../../utils/scryfallSyntax';
import { apiErrorText } from '../../utils/apiError';
import { activeCurrencySymbol } from '../../utils/formatPrice';
import { fillParts, formatCount } from '../../utils/translate';
import { gameLabel } from '../../utils/games';
import { useT } from '../../utils/i18n';

// A sentence with some of its values in bold.
const Bold = ({ t, k, ...values }) => fillParts(t(k), Object.fromEntries(Object.entries(values).map(([name, value]) => [name, <b key={name}>{value}</b>])))
  .map((part, i) => <span key={i}>{part}</span>);

// What is wrong with the card source, in the user's words.
const SOURCE = { INVALID_API_KEY: 'key', POKEMONTCGAPI_KEY_REQUIRED: 'key', RATE_LIMIT_EXCEEDED: 'limit' };
function sourceText(t, error) {
  if (!/^[A-Z_]+$/.test(error.code)) return syntaxErrorText(t, error);
  return t(`finder.source.${SOURCE[error.code] || 'down'}`);
}

const Fixed = ({ t, fix }) => <p className="finder-note"><span><Bold t={t} k="finder.fixed" from={fix.from} to={fix.to} /></span></p>;

// Why the answer is not the whole one, or not quite to what was typed.
export function Notes({ answer, error, offline, game, on }) {
  const { t } = useT();
  const { list, fix } = answer || {};
  const listOf = { game: gameLabel(list?.game || game) };
  return (
    <>
      {offline && <p className="finder-note"><CloudOff size={18} aria-hidden="true" /> <span><Bold t={t} k="finder.offline" state={t('finder.offlineState')} /></span></p>}
      {error && (
        <p className="finder-note">
          <span>{offline ? t('finder.offlineNothing') : apiErrorText(t, error.body, 'finder.noAnswer')}</span>
          <button type="button" className="finder-link" onClick={on.retry}>{t('finder.retry')}</button>
        </p>
      )}
      {list?.state === 'loading' && <p className="finder-note"><span className="spinner finder-spinner" aria-hidden="true" /> <span><Bold t={t} k="finder.listLoading" state={t('finder.listLoadingState', listOf)} /></span></p>}
      {list?.state === 'failed' && <p className="finder-note"><span>{t('finder.listFailed', listOf)}</span></p>}
      {fix && <Fixed t={t} fix={fix} />}
      {answer?.error && <p className="finder-note"><span>{sourceText(t, answer.error)}</span></p>}
    </>
  );
}

// How the line was read: each part of it can be taken out again. What makes no sense
// is said, and the rest counts without it.
export function LookingFor({ answer, game, on }) {
  const { t } = useT();
  const { q, words, chips, bad, also } = answer;
  if (!chips.length && !bad.length && !also.length) return null;
  const symbol = activeCurrencySymbol();
  const one = (chip) => { const { name, value } = chipText(t, chip, game, symbol); return <>{name && `${name} `}<b>{value}</b></>; };
  const Out = ({ line, label, bad: wrong, children }) => (
    <button type="button" className={`finder-chip${wrong ? ' finder-chip--bad' : ''}`} onClick={() => on.line(line)} aria-label={t('finder.takeOut', { what: label })}>
      {children} <X size={14} aria-hidden="true" />
    </button>
  );
  return (
    <>
      {(chips.length > 0 || bad.length > 0) && (
        <div className="finder-chips">
          <span>{t('finder.lookingFor')}</span>
          {words.length > 0 && <Out line={withoutName(q, answer)} label={words.join(' ')}>{t('finder.chip.name')} <b>{words.join(' ')}</b></Out>}
          {chips.map((chip, i) => { const { name, value } = chipText(t, chip, game, symbol); return <Out key={i} line={withoutChip(q, chip)} label={`${name} ${value}`.trim()}>{one(chip)}</Out>; })}
          {bad.map((b, i) => <Out key={`bad${i}`} bad line={withoutChip(q, b)} label={b.text}>{b.text}</Out>)}
        </div>
      )}
      {bad.map((b, i) => <p key={i} className="finder-note finder-note--bad">{b.code === 'unknownKeyword' ? t('finder.noSuchFilter', b.params) : syntaxErrorText(t, b)} {t('finder.restCounts')}</p>)}
      {also.length > 0 && (
        <div className="finder-chips">
          <span>{t('finder.orMeant')}</span>
          {also.map((a, i) => <button key={i} type="button" className="finder-chip finder-chip--also" onClick={() => on.line(a.text)}>{one(a)}</button>)}
        </div>
      )}
      {(bad.length > 0 || chips.some(c => c.k === 'syntax')) && <p className="finder-note finder-examples">{t('finder.youCanType')} {examplesFor(game).map(x => <code key={x}>{x}</code>)}</p>}
    </>
  );
}

function Section({ section, first, on, listLoading, children }) {
  const { t } = useT();
  const { key, count, all, value, game, fix } = section;
  const heading = game ? gameLabel(game) : t(key === 'cards' && listLoading ? 'finder.group.cardsSoFar' : `finder.group.${key}`, { value });
  return (
    <div role="rowgroup" aria-label={heading} className={first ? 'finder-group finder-group--first' : 'finder-group'}>
      <div className="finder-head" role="presentation">
        <span><b>{heading}</b>{count != null && ` ${formatCount(count)}`}</span>
        {all && <button type="button" className="finder-link" onClick={() => on.seeAll(all, game)}>{all === 'all' && count != null ? t('finder.seeAll', { n: formatCount(count) }) : t('finder.seeMore')}</button>}
        {key === 'newest' && <button type="button" className="finder-link" onClick={on.sets}>{t('finder.allSets')}</button>}
      </div>
      {fix && <Fixed t={t} fix={fix} />}
      {children}
    </div>
  );
}

const ORDERS = ['cheap', 'dear', 'new', 'old'];

// Every printing of one name, beside the names or in their place.
function Printings({ name, of, rows, total, asking, sort, beside, row, on }) {
  const { t } = useT();
  return (
    <div className="finder-printings">
      <div className="finder-printings-head" role="presentation">
        {!beside && <button type="button" className="finder-back" onClick={on.names} aria-label={t('finder.backToNames')}><ArrowLeft size={20} aria-hidden="true" /></button>}
        <h3>{name}</h3>
        <select value={sort} onChange={(e) => on.sort(e.target.value)} aria-label={t('finder.sortPrintings')}>
          {ORDERS.map(o => <option key={o} value={o}>{t(`finder.order.${o}`)}</option>)}
        </select>
      </div>
      <div role="rowgroup" aria-label={name}>{rows.map(row)}</div>
      {asking && <p className="finder-note"><span className="spinner finder-spinner" aria-hidden="true" /> <span>{t('finder.gettingPrintings')}</span></p>}
      {!asking && total === 0 && <p className="finder-note">{t('finder.noPrintings')}</p>}
      {total > rows.length && (
        <button type="button" className="finder-link finder-all" onClick={() => on.printings({ name, of })}>{t('finder.allPrintings', { count: total })} <ArrowRight size={16} aria-hidden="true" /></button>
      )}
    </div>
  );
}

// Nothing found, and what to do about it. `scope` is where was looked: all cards, the
// user's own ('mine') or the ones they want ('wanted').
export function Nothing({ answer, offline, game, scope = 'all', on }) {
  const { t } = useT();
  const title = offline || scope === 'mine' ? 'own' : scope === 'wanted' ? 'wanted' : game ? 'title' : 'every';
  const others = !offline && scope !== 'all' ? answer.totals.all : 0;
  return (
    <div className="finder-none">
      <h3>{t(`finder.none.${title}`, { game: gameLabel(game, true), line: answer.q.trim() })}</h3>
      <p>{others ? t('finder.none.others', { count: others }) : t(offline ? 'finder.none.offline' : answer.chips.length ? 'finder.none.filters' : 'finder.none.try')}</p>
      {!offline && !others && game === 'custom' && <button type="button" className="btn btn-primary" onClick={() => on.create(answer.words.join(' '))}><PenLine size={16} aria-hidden="true" /> {t('customCard.createTitle')}</button>}
      {!offline && !others && game !== 'custom' && <button type="button" className="btn btn-secondary" onClick={on.scan}><ScanLine size={16} aria-hidden="true" /> {t('finder.none.scan')}</button>}
    </div>
  );
}

const Key = ({ children }) => <kbd>{children}</kbd>;
function Keys({ empty, magic, exact }) {
  const { t } = useT();
  if (empty) return <p>{fillParts(t('finder.tip'), { a: <b key="a">charizard 151 holo</b>, b: <b key="b">006</b>, c: <b key="c">mew 151</b> })}</p>;
  return (
    <>
      <span><Key>↑</Key> <Key>↓</Key> {t(magic ? 'finder.keys.name' : 'finder.keys.move')}</span>
      {magic && <span><Key>→</Key> {t('finder.keys.printings')}</span>}
      {!magic && <span><Key>Enter</Key> {t(exact ? 'finder.keys.openExact' : 'finder.keys.open')}</span>}
      <span><Key>+</Key> {t('finder.keys.add')}</span>
      <span><Key>Esc</Key> {t('finder.keys.close')}</span>
    </>
  );
}

// The panel under the search box: what the line finds, as lines to press. It shows and
// reports; Finder.jsx has the state and the keys. `on` holds what can be pressed.
export default function FinderPanel({ id, rowId, chosen, line, game, answer, error, settled, offline, phone, sections, printings, beside, sort, said, actions, justAdded, on }) {
  const { t } = useT();
  const empty = !line.trim();
  const words = answer?.words || [];
  const row = (r) => (
    <FinderRow key={r.id} id={rowId(r)} row={r} chosen={chosen === r.id} current={r.kind === 'name' && r.name === printings?.name} words={words} chips={answer?.chips} game={game} phone={phone}
      offline={offline} actions={actions} justAdded={justAdded} onOpen={on.open} />
  );
  const listLoading = answer?.list?.state === 'loading';
  const list = sections.map((section, i) => <Section key={section.key} section={section} first={i === 0} on={on} listLoading={listLoading}>{section.rows.map(row)}</Section>);
  const nothing = answer && settled && foundNothing(answer);
  return (
    <div className="finder-panel" aria-busy={!settled}>
      <div id={id} role="grid" aria-label={t('finder.results')} className="finder-scroll" onScroll={on.scroll}>
        <Notes answer={answer} error={error} offline={offline} game={game} on={on} />
        {!empty && answer && <LookingFor answer={answer} game={game} on={on} />}
        {!empty && answer?.hints?.length > 0 && (beside || !printings) && (
          <div className="finder-chips finder-hints">
            {answer.hints.map(h => <button key={h.line} type="button" className="finder-chip finder-chip--hint" onClick={() => on.line(`${h.line} `)}>{h.text}</button>)}
          </div>
        )}
        {nothing && <Nothing answer={answer} offline={offline} game={game} on={on} />}
        {printings && !beside && <Printings {...printings} sort={sort} row={row} on={on} />}
        {printings && beside && <div className="finder-columns"><div className="finder-names">{list}</div><Printings {...printings} sort={sort} beside row={row} on={on} /></div>}
        {!printings && list}
        {phone && empty && <div className="finder-note"><Keys empty /></div>}
      </div>
      {said ? (
        <div className="finder-said" role="status">
          <Check size={18} aria-hidden="true" /> <span>{said.text}</span>
          {said.added && <button type="button" onClick={() => on.change(said)}>{t('finder.change')}</button>}
          {said.undo && <button type="button" onClick={said.undo}><Undo2 size={15} aria-hidden="true" /> {t('toast.undo')}</button>}
        </div>
      ) : !phone && <div className="finder-keys"><Keys empty={empty} magic={!!printings && beside} exact={!!answer?.chips?.length} /></div>}
    </div>
  );
}
