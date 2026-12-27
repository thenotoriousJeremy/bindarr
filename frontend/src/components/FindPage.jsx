import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpDown, Bookmark, Check, ChevronDown, LayoutGrid, List, ListFilter, MousePointerClick, Table2, X } from 'lucide-react';
import CardImage from './CardImage';
import SaveView from './cards/SaveView';
import ViewMenu from './cards/ViewMenu';
import GameChips from './GameChips';
import Modal from './Modal';
import Price from './Price';
import WishlistHeart from './WishlistHeart';
import RiotNotice from './RiotNotice';
import CountOrAdd from './finder/CountOrAdd';
import DeckMatches from './finder/DeckMatches';
import OpenedCard from './finder/OpenedCard';
import PickedBar from './finder/PickedBar';
import { LookingFor, Notes, Nothing } from './finder/FinderPanel';
import { RowBody } from './finder/FinderRow';
import { askServer, useAnswer, useOwnCards } from './finder/useAnswer';
import { useCounts, useElsewhere } from './finder/useFinder';
import { useCardActions } from './finder/useCardActions';
import { cardRow, copyToAdd, examplesFor, isPriceOn, lineOfName, lineTitle, nameRow, ownRow, resultsUrl, stackPlaceText, toggleFilter } from '../utils/finder';
import { findParam, parseFindParam } from '../utils/routes';
import { setTabParam, useTabParam } from '../utils/router';
import { cardKeys } from '../utils/cardKeys';
import { useCurrentGame, useLastGame } from '../utils/currentGame';
import { useApi } from '../utils/useApi';
import { useAdoptGame } from '../utils/useAdoptGame';
import { gameLabel, isGameEnabled } from '../utils/games';
import { conditionShort, printingShort } from '../utils/cardOptions';
import { displayName } from '../utils/languages';
import { activeCurrencySymbol, getCurrency } from '../utils/formatPrice';
import { formatCount } from '../utils/translate';
import { resolveCardPrice } from '../utils/resolveCardPrice';
import { useMediaQuery, usePhone } from '../utils/useMediaQuery';
import { useShownTrigger } from '../utils/useShownTrigger';
import { useWishlist } from '../utils/useWishlist';
import { useT } from '../utils/i18n';

const PAGE = 60;
const SCOPES = ['all', 'mine', 'wanted'];
const VIEWS = [['pictures', LayoutGrid], ['list', List], ['table', Table2]];
const VIEW_KEY = 'find_view';

// ---------------------------------------------------------------- the results

const priceOf = (row, game, chips) => resolveCardPrice(row.card, row.kind === 'own' ? row.stack.finish : copyToAdd(row.card, chips, game).printing);

// What tells one of their own copies from another; for a card they have none of, the
// finish that would be added.
function aboutRow(t, row, game, chips) {
  if (row.kind !== 'own') return row.card.incomplete ? '' : printingShort(t, copyToAdd(row.card, chips, game).printing, game);
  const { stack } = row;
  return [printingShort(t, stack.finish, game), stack.grader ? `${stack.grader} ${stack.grade ?? ''}`.trim() : conditionShort(t, stack.condition)].filter(Boolean).join(' · ');
}

// The count and the heart of a row, or while cards are being picked whether it is.
function Acts({ row, picked, showToast, size = 18, ...rest }) {
  if (picked !== undefined) return <span className={`find-pick${picked ? ' is-on' : ''}`} aria-hidden="true">{picked && <Check size={16} strokeWidth={3} />}</span>;
  return (
    <>
      <CountOrAdd row={row} {...rest} />
      <WishlistHeart card={row.card} showToast={showToast} variant="plain" size={size} />
    </>
  );
}

function Tile({ row, onOpen, picked, ...rest }) {
  const { t } = useT();
  const { card } = row;
  const { game, chips } = rest;
  const price = priceOf(row, game, chips);
  return (
    <li data-card={card.id} className={`find-tile${picked ? ' is-picked' : ''}`}>
      <button type="button" data-open="" className="find-tile-open" aria-pressed={picked} onClick={() => onOpen(row)}>
        <CardImage card={card} alt="" loading="lazy" />
        <b>{displayName(card)}</b>
        <span className="find-tile-about">{card.set_name}</span>
        {row.kind === 'own' && <span className="find-tile-about">{aboutRow(t, row, game, chips)} · {stackPlaceText(t, row.stack)}</span>}
        <span className="find-tile-line"><span>{card.number ? `#${card.number}` : ''}</span>{price > 0 && <b><Price value={price} currency={card.price_currency} /></b>}</span>
      </button>
      <div className="find-tile-act"><Acts row={row} picked={picked} {...rest} /></div>
    </li>
  );
}

function Line({ row, words, phone, onOpen, picked, ...rest }) {
  return (
    <li data-card={row.card.id} className="find-line">
      <button type="button" data-open="" className="find-line-open" aria-pressed={picked} onClick={() => onOpen(row)}><RowBody row={row} words={words} game={rest.game} chips={rest.chips} phone={phone} /></button>
      <Acts row={row} picked={picked} {...rest} />
    </li>
  );
}

function TableRow({ row, onOpen, picked, ...rest }) {
  const { t } = useT();
  const { card } = row;
  const price = priceOf(row, rest.game, rest.chips);
  return (
    <tr data-card={card.id}>
      <td><button type="button" data-open="" className="finder-link" aria-pressed={picked} onClick={() => onOpen(row)}>{displayName(card)}</button></td>
      <td>{card.set_name}</td>
      <td>{card.number}</td>
      <td>{card.rarity}</td>
      <td>{aboutRow(t, row, rest.game, rest.chips)}</td>
      <td className="find-number">{price > 0 && <Price value={price} currency={card.price_currency} />}</td>
      <td><div className="find-table-act"><Acts row={row} picked={picked} size={16} {...rest} /></div></td>
    </tr>
  );
}

const ROW = { pictures: Tile, list: Line, table: TableRow };

// The same for a card that stands for all its printings (Magic): what is behind it.
function NameTile({ row, game, onOpen }) {
  const { t } = useT();
  return (
    <li className="find-tile">
      <button type="button" className="find-tile-open" onClick={() => onOpen(row)}>
        <CardImage card={{ name: row.name, game, image_url: row.picture }} alt="" loading="lazy" />
        <b>{row.name}</b>
        <span className="find-tile-line"><span>{row.printings > 0 && t('finder.printings', { count: row.printings })}</span>{row.have > 0 && <b>{t('panel.have', { count: row.have })}</b>}</span>
      </button>
    </li>
  );
}
const NameLine = ({ row, words, game, onOpen }) => (
  <li className="find-line"><button type="button" className="find-line-open" onClick={() => onOpen(row)}><RowBody row={row} words={words} game={game} phone /></button></li>
);
const NameTableRow = ({ row, onOpen }) => (
  <tr>
    <td><button type="button" className="finder-link" onClick={() => onOpen(row)}>{row.name}</button></td>
    <td>{row.printings > 0 && formatCount(row.printings)}</td>
    <td>{row.have > 0 && formatCount(row.have)}</td>
  </tr>
);
const NAME_ROW = { pictures: NameTile, list: NameLine, table: NameTableRow };

const COLUMNS = ['name', 'set', 'number', 'rarity', 'finish', 'price', 'copies'];
const NAME_COLUMNS = ['name', 'printings', 'copies'];

// One page of results. `found` is useAnswer's for it; until that is in, as many empty
// places as it will fill keep the page's height.
function Page({ found, expected, view, game, phone, offline, showToast, onChanged, onOpen, picked, onLoaded }) {
  const { answer, answered } = found;
  const chips = answer?.chips;
  const say = ({ text, undo }) => showToast(text, undo && { onAction: undo });
  const actions = useCardActions({ game, chips, answered, onChanged, say });
  useEffect(() => { if (answer && !answer.byName) onLoaded(answer.rows); }, [answer, onLoaded]);
  if (!answer) {
    return Array.from({ length: Math.min(expected, PAGE) }, (_, i) => (view === 'table'
      ? <tr key={i} className="find-blank"><td colSpan={7} /></tr> : <li key={i} className="find-blank" />));
  }
  if (answer.byName) {
    const Row = NAME_ROW[view];
    return answer.rows.map(nameRow).map(row => <Row key={row.id} row={row} words={answer.words} game={game} onOpen={(one) => onOpen(one, answer)} />);
  }
  const Row = ROW[view];
  return answer.rows.map((r) => {
    // Whether it is wanted, the heart beside it says.
    const row = answer.scope === 'mine' ? ownRow(r) : cardRow({ ...r, want: null });
    return <Row key={row.id} row={row} words={answer.words} chips={chips} game={game} phone={phone} actions={actions} offline={offline} showToast={showToast} picked={picked ? picked.has(row.card.id) : undefined} onOpen={(one) => onOpen(one, answer)} />;
  });
}

function NextPage({ question, ask, offset, stamp, ...rest }) {
  const found = useAnswer(`${question}\n${offset}`, (deep, signal) => ask({ offset, deep }, signal), { stamp });
  return <Page found={found} {...rest} />;
}

// ---------------------------------------------------------------- narrowing down

function Choice({ checked, onChange, n, children }) {
  return (
    <label className="find-choice">
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span>{children}</span>
      {n != null && <span className="find-choice-n">{formatCount(n)}</span>}
    </label>
  );
}

const FEW = 5;
function Choices({ title, items, more, children }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  // The ones in use stay in sight, however far down the list they are.
  const shown = all ? items : items.filter((x, i) => i < FEW || x.on);
  const rest = items.length - shown.length;
  return (
    <fieldset className="find-choices">
      <legend>{title}</legend>
      {shown.map(children)}
      {rest > 0 && <button type="button" className="finder-link" onClick={() => setAll(true)}>{t(more, { count: rest })}</button>}
      {all && items.length > FEW && <button type="button" className="finder-link" onClick={() => setAll(false)}>{t('find.fewer')}</button>}
    </fieldset>
  );
}

const NONE = {};

// The choices beside the results. Each is a word of the line, put in or taken out, so
// the line always says all that is asked for.
function Narrow({ line, answer, onLine }) {
  const { t } = useT();
  const { q, game, chips, facets, totals, scope } = answer;
  const symbol = activeCurrencySymbol();
  // A box shows what was pressed at once; the answer that follows has the last word.
  const [pressed, setPressed] = useState({ answer, on: NONE });
  const now = pressed.answer === answer ? pressed.on : NONE;
  const choice = (what, key, value, on) => {
    const id = `${what}|${key}`;
    const checked = now[id] ?? on;
    return { checked, onChange: () => { setPressed({ answer, on: { ...now, [id]: !checked } }); onLine(toggleFilter(line, chips, what, value, checked, q)); } };
  };
  const is = (value) => chips.some(c => c.k === 'st' && c.val === value);
  const mine = is('mine');
  const missing = is('missing');
  return (
    <>
      {(scope === 'all' || mine || missing) && (
        <fieldset className="find-choices">
          <legend>{t('cards.show')}</legend>
          <Choice {...choice('is', 'mine', 'mine', mine)} n={missing ? null : totals.cards}>{t('find.onlyMine')}</Choice>
          <Choice {...choice('is', 'missing', 'missing', missing)} n={mine || answer.byName || totals.cards == null || totals.all < totals.cards ? null : totals.all - totals.cards}>{t('find.onlyMissing')}</Choice>
        </fieldset>
      )}
      <Choices title={t('panel.set')} items={facets.sets} more="common.nMore">
        {s => <Choice key={s.id} {...choice('set', s.id, s.name, s.on)} n={s.n}>{s.name}</Choice>}
      </Choices>
      <Choices title={t('panel.rarity')} items={facets.rarities} more="common.nMore">
        {r => <Choice key={r.value} {...choice('rarity', r.value, r.value, r.on)} n={r.n}>{r.value}</Choice>}
      </Choices>
      <Choices title={t('find.price')} items={facets.prices.map(p => ({ ...p, on: isPriceOn(chips, p) })).filter(p => p.n > 0 || p.on)}>
        {({ from, to, n, on }) => (
          <Choice key={from} {...choice('price', from, { from, to }, on)} n={n}>
            {!from ? t('find.under', { price: `${symbol}${to}` }) : !to ? t('find.over', { price: `${symbol}${from}` }) : t('find.between', { from: `${symbol}${from}`, to: `${symbol}${to}` })}
          </Choice>
        )}
      </Choices>
      <details className="find-choices">
        <summary>{t('find.moreWays')}</summary>
        <p>{t('find.moreWaysHint')}</p>
        <div className="finder-chips">{examplesFor(game).map(x => <button key={x} type="button" className="finder-chip" onClick={() => onLine(`${line} ${x}`)}>{x}</button>)}</div>
      </details>
    </>
  );
}

// ---------------------------------------------------------------- the page

// Everything the line in the search box finds (finder/Finder.jsx): "See all", or Enter
// with nothing chosen. The address holds the line, the game, where to look and the
// order, so a page of results can be kept, sent and gone back to.
function FindPage({ active = true, statsTrigger = 0, offline = false, showToast, nav, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const { game: named, q, scope, sort } = parseFindParam(useTabParam('find'));
  const every = !useCurrentGame();
  const here = useLastGame();
  const game = isGameEnabled(named) ? named : here;
  const wide = useMediaQuery('(min-width: 1000px)');
  const phone = usePhone();
  const [view, setView] = useState(() => { const kept = localStorage.getItem(VIEW_KEY); return VIEWS.some(([v]) => v === kept) ? kept : 'pictures'; });
  const [pages, setPages] = useState({ of: null, n: 1 });
  const [narrowing, setNarrowing] = useState(false);
  const [opened, setOpened] = useState(null);
  // Cards picked to do something with, as a Map of id -> card; null while none are being.
  const [picking, setPicking] = useState({ of: null, cards: null });

  useAdoptGame(active, q ? game : null);

  const go = (change, options) => setTabParam('find', findParam({ game, q, scope, sort, ...change }), options);
  const where = offline ? 'mine' : scope;

  // Asked again when something changed: here, in another tab, or in what is wanted (not
  // where that would take a card from under the heart just pressed).
  const [stamp, setStamp] = useState(0);
  const stamps = useRef(0);
  const askAgain = useCallback(() => { stamps.current += 1; setStamp(stamps.current); return stamps.current; }, []);
  const shown = useShownTrigger(statsTrigger, active);
  const wishes = useWishlist().getVersion();
  const last = useRef({ shown, wishes });
  useEffect(() => {
    const changed = last.current.shown !== shown || (last.current.wishes !== wishes && where !== 'wanted');
    last.current = { shown, wishes };
    if (changed) askAgain();
  }, [shown, wishes, where, askAgain]);

  // This search, kept as a view: it is then beside the cards (cards/CardsSide.jsx).
  const views = useApi('/api/views', null, { enabled: active && !offline && !!q, deps: [shown] });
  const asked = { game, q, scope, sort };
  const kept = views.data?.views?.find(v => v.config.find && findParam(v.config.find) === findParam(asked));

  const ownCards = useOwnCards(offline);
  const ask = ({ offset = 0, deep = false }, signal) => {
    if (!offline) return askServer(resultsUrl({ game, q, scope, sort, lang: 'en', currency: getCurrency(), limit: PAGE, offset, deep }), signal);
    return ownCards(game).then(own => own.page(q));
  };
  const question = q ? [game, q, where, sort, offline].join('\n') : null;
  const first = useAnswer(question, (deep, signal) => ask({ deep }, signal), { stamp });
  // Another line's results stay until this one's are in; another game's do not.
  const answer = first.answer?.game === game ? first.answer : null;
  const n = pages.of === question ? pages.n : 1;
  const more = first.settled && !!answer && !offline && n * PAGE < answer.total;

  // Copies of one's own are changed several at a time on the Cards page.
  const canPick = !offline && where !== 'mine' && !!answer && !answer.byName && answer.rows.length > 0;
  const picks = `${game}\n${q}\n${where}`;
  const picked = canPick && picking.of === picks ? picking.cards : null;
  const pick = (cards) => setPicking({ of: picks, cards });
  // Every card on screen, which "Select all" takes.
  const loaded = useRef({ of: null, cards: new Map() });
  const onLoaded = useCallback((list) => {
    if (loaded.current.of !== picks) loaded.current = { of: picks, cards: new Map() };
    for (const r of list) { const { card } = cardRow({ ...r, want: null }); loaded.current.cards.set(card.id, card); }
  }, [picks]);

  const showMore = () => setPages({ of: question, n: n + 1 });
  const end = useRef(null);
  const next = useRef(showMore);
  useLayoutEffect(() => { next.current = showMore; });
  useEffect(() => {
    if (!more || !active || !end.current) return undefined;
    const observer = new IntersectionObserver(([e]) => { if (e.isIntersecting) next.current(); }, { rootMargin: '600px' });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [more, active, n]);

  const none = first.settled && !!answer && !answer.rows.length && !answer.asking && answer.list?.state !== 'loading';
  const elsewhere = useElsewhere(!every && (none || (first.settled && !!answer?.fix)) && !offline && scope === 'all', q, game);
  const counts = useCounts(every && !!q && !offline && scope === 'all', q);

  if (!q) return <p className="find-empty">{t('find.empty')}</p>;

  const onOpen = (row, { chips, ...of }) => {
    if (picked) {
      setPicking(now => {
        const cards = new Map(now.cards);
        if (!cards.delete(row.card.id)) cards.set(row.card.id, row.card);
        return { of: picks, cards };
      });
      return;
    }
    if (row.kind === 'name') onLine(lineOfName(row.name, { chips, ...of }));
    else if (row.kind === 'own') setOpened(row.stack.rows ? { rows: row.stack.rows } : { entries: row.stack.entries });
    else if (row.entries.length) setOpened({ entries: row.entries });
    else setOpened({ card: { ...row.card, game }, start: (one) => copyToAdd(one, chips, game) });
  };
  // Space begins picking with the card it is pressed on.
  const keys = (e) => cardKeys(e, picked || !canPick ? {} : { choose: (id) => { const card = loaded.current.cards.get(id); if (card) pick(new Map([[id, card]])); } });
  const pickView = (v) => { setView(v); localStorage.setItem(VIEW_KEY, v); };
  const onLine = (line) => go({ q: line });
  const on = { line: onLine, retry: askAgain, scan: nav.scan, create: nav.createCard };
  const totals = answer?.totals;
  const orders = ['best', 'new', 'cheap', 'dear', 'name', ...(where === 'mine' ? ['added'] : [])];

  const page = { view, game, phone, offline, showToast, onChanged: askAgain, onOpen, picked, onLoaded };
  const rows = (
    <>
      <Page found={{ ...first, answer }} expected={PAGE} {...page} />
      {answer && Array.from({ length: n - 1 }, (_, i) => (
        <NextPage key={`${question}\n${i}`} question={question} ask={ask} stamp={stamp} offset={(i + 1) * PAGE} expected={answer.total - (i + 1) * PAGE} {...page} />
      ))}
    </>
  );
  const narrow = answer?.facets && <Narrow line={q} answer={answer} onLine={onLine} />;
  const tools = (
    <div className="find-tools">
      {canPick && (
        <button type="button" className="finder-chip" aria-pressed={!!picked} onClick={() => { setNarrowing(false); pick(picked ? null : new Map()); }}>
          <MousePointerClick size={16} aria-hidden="true" /> {t('collection.select')}
        </button>
      )}
      {!offline && (
        <label className="find-sort">
          <ArrowUpDown size={16} aria-hidden="true" />
          <select value={sort} onChange={(e) => go({ sort: e.target.value }, { replace: true })} aria-label={t('find.sort')}>
            {orders.map(s => <option key={s} value={s}>{t(`find.order.${s}`)}</option>)}
          </select>
        </label>
      )}
      <div className="find-views" role="group" aria-label={t('find.view')}>
        {VIEWS.map(([v, Icon]) => (
          <button key={v} type="button" className="finder-tool" aria-pressed={view === v} onClick={() => pickView(v)} aria-label={t(`find.views.${v}`)} title={t(`find.views.${v}`)}><Icon size={18} aria-hidden="true" /></button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="find-page">
      {wide && <aside className="find-side" aria-label={t('find.filter')}>{narrow}</aside>}
      <section className="find-main" aria-busy={!first.settled}>
        {every && <GameChips value={game} onChange={(g) => go({ game: g })} counts={counts} />}
        <div className="find-head">
          <div className="find-title">
            <h2>{(answer && lineTitle(t, answer, game, activeCurrencySymbol())) || t('find.title')}</h2>
            {totals && <p>{totals.cards > 0 ? t(`find.found.${answer.unit}`, { count: totals.all, have: totals.cards }) : t(`finder.${answer.unit}`, { count: totals.all })}</p>}
          </div>
          {!phone && tools}
        </div>
        {!offline && (
          <div className="find-where">
            <div role="group" aria-label={t('find.where')}>
              {SCOPES.map(s => (
                <button key={s} type="button" className="finder-chip" aria-pressed={where === s} onClick={() => go({ scope: s, sort: s !== 'mine' && sort === 'added' ? 'best' : sort }, { replace: true })}>
                  {t(`find.${phone ? 'scopeShort' : 'scope'}.${s}`)}{totals?.[s] != null && <b>{formatCount(totals[s])}</b>}
                </button>
              ))}
            </div>
            {!wide && narrow && <button type="button" className="finder-chip find-narrow" onClick={() => setNarrowing(true)}><ListFilter size={16} aria-hidden="true" /> {t('find.filter')}{answer.chips.length > 0 && <b>{formatCount(answer.chips.length)}</b>}</button>}
          </div>
        )}
        <Notes answer={answer} error={first.error} offline={offline} game={game} on={on} />
        {answer && <LookingFor answer={answer} game={game} on={on} />}
        {!offline && views.data && !picked && (
          <div className="cards-asked">
            {kept ? (
              <ViewMenu own={kept} buttonClassName="finder-link" showToast={showToast} onSaved={() => views.refetch()} onGone={() => views.refetch()} onBack={() => views.refetch()}>
                <Bookmark size={16} fill="currentColor" aria-hidden="true" /> {kept.name} <ChevronDown size={14} aria-hidden="true" />
              </ViewMenu>
            ) : <SaveView key={question} view={{ find: asked }} suggest={q} said="views.savedFind" onSaved={() => views.refetch()} showToast={showToast} />}
          </div>
        )}
        {!offline && where === 'all' && answer?.chips.length === 0 && <DeckMatches game={game} words={q} />}
        {picked && (
          <PickedBar
            picked={picked} total={Math.min(n * PAGE, answer.total)} game={game} chips={answer.chips}
            onAll={() => pick(new Map(loaded.current.cards))} onClear={() => pick(new Map())} onDone={() => pick(null)} onChanged={askAgain} showToast={showToast}
          />
        )}
        {elsewhere.length > 0 && (
          <div className="finder-chips">
            <span>{t('finder.group.elsewhere')}</span>
            {elsewhere.map(x => <button key={x.game} type="button" className="finder-chip" onClick={() => go({ game: x.game })}>{gameLabel(x.game)} <b>{formatCount(x.cards)}</b></button>)}
          </div>
        )}
        {none ? (
          <Nothing answer={answer} offline={offline} game={game} scope={where} on={on} />
        ) : view === 'table' ? (
          <div className="find-table" onKeyDownCapture={keys}><table>
            <thead><tr>{(answer?.byName ? NAME_COLUMNS : COLUMNS).map(c => <th key={c} scope="col">{t(`find.col.${c}`)}</th>)}</tr></thead>
            <tbody>{rows}</tbody>
          </table></div>
        ) : <ul className={`find-results find-results--${view}`} onKeyDownCapture={keys}>{rows}</ul>}
        {more && <button ref={end} type="button" className="btn btn-secondary find-more" onClick={showMore}>{t('find.more')}</button>}
        {game === 'riftbound' && <RiotNotice />}
      </section>
      {narrowing && !wide && narrow && (
        <Modal onClose={() => setNarrowing(false)} label={t('find.filter')} overlayClassName="modal-overlay modal-overlay--sheet" className="add-sheet find-sheet">
          <div className="add-sheet-head">
            <h2>{t('find.filter')}</h2>
            <button type="button" className="finder-tool" onClick={() => setNarrowing(false)} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
          </div>
          <div className="find-sheet-body">
            {phone && tools}
            {narrow}
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setNarrowing(false)}>{t('cards.showN', { count: answer.total })}</button>
        </Modal>
      )}
      <OpenedCard what={opened} onClose={() => setOpened(null)} onChanged={askAgain} showToast={showToast} onShowCopy={(card) => { setOpened(null); nav.showCopy(card); }} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade} />
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(FindPage);
