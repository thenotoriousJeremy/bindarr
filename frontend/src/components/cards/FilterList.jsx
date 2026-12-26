import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import Modal from '../Modal';
import ScryfallSyntaxHelp from '../ScryfallSyntaxHelp';
import { FILTER_GROUPS, chipsOf, findFilters, listFilters, setTo } from '../../utils/cardFilters';
import { compileCollectionFilter, syntaxErrorText } from '../../utils/scryfallSyntax';
import { activeCurrencySymbol } from '../../utils/formatPrice';
import { useBackGuard } from '../../utils/useBackGuard';
import { useStableCallback } from '../../utils/useStableCallback';
import { formatCount } from '../../utils/translate';
import { useT } from '../../utils/i18n';

const FEW = 12;

function Tick({ checked, onChange, n, title, children }) {
  return (
    <label className="find-choice" title={title}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
      {n != null && <span className="find-choice-n">{formatCount(n)}</span>}
    </label>
  );
}

function Values({ filter, view, set }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const picked = view[filter.key];
  const isOn = (o) => picked.some(v => String(v) === String(o.value));
  const shown = all ? filter.options : filter.options.filter((o, i) => i < FEW || isOn(o));
  const rest = filter.options.length - shown.length;
  return (
    <>
      {shown.map(o => (
        <Tick key={o.value} checked={isOn(o)} n={o.n} onChange={(on) => set({ [filter.key]: on ? [...picked, o.value] : picked.filter(v => String(v) !== String(o.value)) })}>{o.label}</Tick>
      ))}
      {rest > 0 && <button type="button" className="finder-link" onClick={() => setAll(true)}>{t('common.nMore', { count: formatCount(rest) })}</button>}
    </>
  );
}

function Range({ filter, view, set }) {
  const { t } = useT();
  const money = filter.type === 'money';
  const end = (key, label) => (
    <label className="add-field">
      <span>{t(label)}{money && ` (${activeCurrencySymbol()})`}</span>
      <input type={money ? 'number' : 'date'} inputMode={money ? 'decimal' : undefined} step={money ? 'any' : undefined} className="input-control" value={view[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return <div className="filter-range">{end(filter.min, 'filters.lowest')}{end(filter.max, 'filters.highest')}</div>;
}

// What one filter can be set to.
function Setting({ filter, view, set, game, syntax }) {
  const { t } = useT();
  if (filter.kind === 'choice') return <Values key={filter.id} filter={filter} view={view} set={set} />;
  if (filter.kind === 'range') return <Range filter={filter} view={view} set={set} />;
  if (filter.kind === 'ticks') {
    return (
      <>
        {filter.ticks.map(x => <Tick key={x.label} checked={x.on} title={x.hint} onChange={(on) => set(x.put(on))}>{x.label}</Tick>)}
        {filter.least && (
          <label className="add-field">
            <span>{filter.least.label}</span>
            <input type="number" min="1" inputMode="numeric" className="input-control" value={view[filter.least.key]} onChange={(e) => set({ [filter.least.key]: e.target.value })} />
          </label>
        )}
      </>
    );
  }
  return (
    <>
      <input type="search" className="input-control" value={view.searchFilter} onChange={(e) => set({ searchFilter: e.target.value })} aria-label={t('filters.wordsLabel')} placeholder={t('filters.wordsLabel')} />
      {syntax?.error && <p role="alert" className="cards-bad">{syntaxErrorText(t, syntax.error)}</p>}
      <ScryfallSyntaxHelp context="collection" game={game} />
    </>
  );
}

// A chip for each thing the cards are narrowed down by, which takes that one off.
export function FilterChips({ chips, set }) {
  const { t } = useT();
  return chips.map(chip => (
    <button key={chip.id} type="button" className="finder-chip filter-chip" onClick={() => set(chip.off)} aria-label={t('filters.remove', { name: chip.of, value: chip.label })}>
      {chip.text} <X size={14} aria-hidden="true" />
    </button>
  ));
}

// Every filter in one list (utils/cardFilters.js), to look through or to type in: beside
// it are the values of the one that is open. On a phone one takes the place of the other,
// in a sheet. Each change shows at once in the cards behind it.
export default function FilterList({ view, set, clear, rows, places, tags, game, only, syntax, on, count, phone, about, tools, onClose }) {
  const { t } = useT();
  const [typed, setTyped] = useState('');
  const [openId, setOpenId] = useState(null);
  const box = useRef(null);
  const input = useRef(null);
  const filters = useMemo(() => listFilters(t, { view, rows, places, tags, game, only }), [t, view, rows, places, tags, game, only]);
  const isSyntax = useMemo(() => { const read = compileCollectionFilter(typed); return !!read && !read.error; }, [typed]);
  const hits = findFilters(t, filters, view, typed, isSyntax);
  // The one that is on comes first when nothing was opened yet; on a phone, the list does.
  const open = filters.find(f => f.id === openId) || (phone ? null : filters.find(f => setTo(t, f, view).length) || filters.find(f => f.id === 'set') || filters.find(f => f.kind === 'choice') || filters[0]);

  useBackGuard(phone && !!open, () => setOpenId(null));

  // Up and down go through what was found, from the box and back to it. Beside the cards
  // it is no dialog: Esc (which first empties the box) closes it, and so does a press
  // anywhere else.
  const onKey = useStableCallback((e) => {
    if (e.key === 'Escape' && !phone) {
      e.stopPropagation();
      if (typed) { setTyped(''); return; }
      onClose();
      document.querySelector('[data-filters]')?.focus();
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const stops = [input.current, ...box.current.querySelectorAll('.filter-hit')];
    const at = stops.indexOf(document.activeElement);
    const next = stops[at + (e.key === 'ArrowDown' ? 1 : -1)];
    if (at < 0 || !next) return;
    e.preventDefault();
    next.focus();
  });
  const onDown = useStableCallback((e) => { if (!phone && !box.current?.contains(e.target) && !e.target.closest?.('[data-filters], .toast')) onClose(); });
  useEffect(() => {
    const at = box.current;
    if (!phone) input.current?.focus({ preventScroll: true });
    at.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { at.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [phone, onKey, onDown]);

  const take = (hit) => {
    if (hit.open) setOpenId(hit.open); else set(hit.change);
    setTyped('');
    input.current?.focus({ preventScroll: true });
  };
  const show = (id) => { setTyped(''); setOpenId(id); };

  const search = (
    <form className="filter-find" onSubmit={(e) => { e.preventDefault(); if (hits.length) take(hits[0]); }}>
      <label htmlFor="filter-find">{t('filters.find')}</label>
      <div>
        <Search size={18} aria-hidden="true" />
        <input id="filter-find" ref={input} className="input-control" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('filters.findPlaceholder')} autoComplete="off" enterKeyHint="done" />
      </div>
    </form>
  );
  const found = (
    <ul className="filter-hits">
      {hits.map((hit, i) => (
        <li key={hit.id}>
          <button type="button" className={`filter-hit${i === 0 ? ' is-first' : ''}`} aria-pressed={hit.open || hit.id === 'says' ? undefined : !!hit.on} onClick={() => take(hit)}>
            <span>{hit.of && <small>{hit.of}</small>}{hit.label}</span>
            {hit.on && <Check size={16} aria-hidden="true" />}
            {hit.n != null && <span className="find-choice-n">{formatCount(hit.n)}</span>}
            {hit.open && <ChevronRight size={16} aria-hidden="true" />}
          </button>
        </li>
      ))}
    </ul>
  );
  const names = FILTER_GROUPS.filter(group => filters.some(f => f.group === group)).map(group => (
    <section key={group}>
      <h3>{t(`filters.group.${group}`)}</h3>
      <ul>
        {filters.filter(f => f.group === group).map((f) => {
          const now = setTo(t, f, view).map(x => x.label).join(', ');
          return (
            <li key={f.id}>
              <button type="button" className="filter-name" aria-current={open?.id === f.id ? 'true' : undefined} onClick={() => show(f.id)}>
                <span>{f.label}</span>
                {now ? <b>{now}</b> : phone && group !== 'shown' && <small>{t('filters.any')}</small>}
                {phone && <ChevronRight size={16} aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  ));
  const setting = open && (
    <section className="filter-values" aria-label={open.label}>
      <h3>{open.label}</h3>
      <Setting key={open.id} filter={open} view={view} set={set} game={game} syntax={syntax} />
    </section>
  );
  const done = <button type="button" className="btn btn-primary" onClick={onClose}>{t('cards.showN', { count })}</button>;
  const wipe = on > 0 && <button type="button" className="finder-link" onClick={clear}>{t('common.clearFilters')}</button>;

  if (phone) {
    return (
      <Modal onClose={onClose} label={t('find.filter')} overlayClassName="modal-overlay modal-overlay--sheet" className="add-sheet find-sheet filter-sheet">
        <div className="add-sheet-head">
          <div><h2>{t('find.filter')}</h2>{about && <p>{about}</p>}</div>
          {wipe}
          <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="find-sheet-body" ref={box}>
          {open && !typed ? (
            <>
              <button type="button" className="finder-link filter-back" onClick={() => setOpenId(null)}><ChevronLeft size={16} aria-hidden="true" /> {t('filters.all')}</button>
              {setting}
            </>
          ) : (
            <>
              {!typed && tools}
              {search}
              <div className="finder-chips"><FilterChips chips={chipsOf(t, filters, view)} set={set} /></div>
              {typed.trim() ? found : <div className="filter-names">{names}</div>}
            </>
          )}
        </div>
        {done}
      </Modal>
    );
  }
  return (
    <div className="filter-at"><section ref={box} className="glass-panel filter-panel" aria-label={t('find.filter')}>
      {search}
      {typed.trim() ? found : <div className="filter-panes"><nav className="filter-names" aria-label={t('filters.all')}>{names}</nav>{setting}</div>}
      <div className="filter-foot">{wipe || <span />}{done}</div>
    </section></div>
  );
}
