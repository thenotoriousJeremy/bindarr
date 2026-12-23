import { useMemo } from 'react';
import MultiSelectDropdown from '../MultiSelectDropdown';
import ScryfallSyntaxHelp from '../ScryfallSyntaxHelp';
import { CONDITIONS, COPY_FLAGS, GRADERS, conditionLabel, printingLabel, printingsFor } from '../../utils/cardOptions';
import { syntaxErrorText } from '../../utils/scryfallSyntax';
import { LEGACY_GAME, takesGame } from '../../utils/games';
import { useT } from '../../utils/i18n';

const valuesOf = (rows, read) => Array.from(new Set(rows.flatMap(read).filter(v => v != null && v !== '')));
const plain = (values) => values.sort().map(v => ({ value: v, label: v }));

// What a copy can be linked to: each opened box or pack, by its name, shop and day.
function sealedUnits(t, rows) {
  const units = new Map();
  for (const item of rows) {
    if (item.sealed_unit_id == null || units.has(item.sealed_unit_id)) continue;
    const details = [item.sealed_product_store, item.sealed_product_date, item.sealed_unit_number ? t('sealed.unitLabel', { n: item.sealed_unit_number }) : null].filter(Boolean);
    units.set(item.sealed_unit_id, [item.sealed_product_name || t('sealed.otherType'), ...details].join(' · '));
  }
  return [...units].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

function Tick({ checked, onChange, title, children }) {
  return <label className="find-choice" title={title}><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>;
}

// Everything the cards can be narrowed down by, and how equal copies are put together.
// The values offered are those the copies have.
export default function CopyFilters({ view, set, rows, places, tags, game, syntax }) {
  const { t } = useT();
  const has = useMemo(() => ({
    sets: plain(valuesOf(rows, r => r.set_name)),
    supertypes: plain(valuesOf(rows, r => r.supertype)),
    types: plain(valuesOf(rows, r => r.types || [])),
    rarities: plain(valuesOf(rows, r => r.rarity)),
    languages: plain(valuesOf(rows, r => r.language)),
    costs: valuesOf(rows, r => r.cmc).sort((a, b) => a - b).map(c => ({ value: String(c), label: String(c) })),
    units: sealedUnits(t, rows),
    // The game's finishes, else those of every game there is.
    printings: printingsFor(game ? [game] : valuesOf(rows, r => r.game || LEGACY_GAME)),
  }), [rows, game, t]);

  const choices = [
    ['locationFilter', 'collection.fLocation', 'collection.allLocations', [{ value: 'unassigned', label: t('bulk.unassignedPile') }, ...places.filter(l => takesGame(l, game)).map(l => ({ value: l.id, label: l.name }))]],
    ['tagFilter', 'tags.title', 'collection.allTags', tags.map(tag => ({ value: tag.id, label: tag.name }))],
    ['sealedLinkFilter', 'collection.fSealedLink', 'collection.allSealedLinks', [{ value: '__unlinked', label: t('collection.notLinkedToSealed') }, ...has.units]],
    ['setFilter', 'collection.fSet', 'collection.allSets', has.sets],
    ['supertypeFilter', 'collection.fSupertype', 'collection.allSupertypes', has.supertypes],
    ['typeFilter', 'collection.fType', 'collection.allTypes', has.types],
    ['rarityFilter', 'collection.fRarity', 'collection.allRarities', has.rarities],
    ['conditionFilter', 'card.condition', 'collection.allConditions', CONDITIONS.map(c => ({ value: c, label: conditionLabel(t, c) }))],
    ['printingFilter', 'card.printing', 'collection.allPrintings', has.printings.map(p => ({ value: p.value, label: printingLabel(t, p.value, game || undefined) }))],
    // Any graded comes first: one's slabs are asked for more often than one grader's.
    ['graderFilter', 'card.grader', 'collection.allGraders', [{ value: '__graded', label: t('collection.anyGraded') }, ...GRADERS.map(g => ({ value: g, label: g === 'Raw' ? t('card.graderRaw') : g }))]],
    ['flagFilter', 'copyFlag.group', 'collection.anyMarks', COPY_FLAGS.map(f => ({ value: f, label: t(`copyFlag.${f}`) }))],
    ...(has.costs.length ? [['cmcFilter', 'collection.fManaValue', 'collection.allManaValues', has.costs]] : []),
    ['languageFilter', 'card.language', 'collection.allLanguages', has.languages],
  ];
  const numbers = [
    ['minPriceFilter', 'collection.fMinPrice'], ['maxPriceFilter', 'collection.fMaxPrice'], ['paidMin', 'collection.fPaidMin'], ['paidMax', 'collection.fPaidMax'],
    ['gainMin', 'collection.fGainMin'], ['gainMax', 'collection.fGainMax'], ['addedFrom', 'collection.fAddedFrom', 'date'], ['addedTo', 'collection.fAddedTo', 'date'],
    ['minQty', 'collection.fMinQty'],
  ];
  const tick = (key, label, title) => <Tick key={key} checked={view[key]} onChange={(on) => set({ [key]: on })} title={title && t(title)}>{t(label)}</Tick>;

  return (
    <div className="cards-filters">
      <div>
        <input type="search" className="input-control" value={view.searchFilter} onChange={(e) => set({ searchFilter: e.target.value })}
          placeholder={t('collection.searchPlaceholder')} aria-label={t('collection.searchLabel')} />
        {syntax?.error && <p role="alert" className="cards-bad">{syntaxErrorText(t, syntax.error)}</p>}
        <ScryfallSyntaxHelp context="collection" game={game} />
      </div>
      <div className="cards-filter-grid">
        {choices.map(([key, label, all, options]) => (
          <div key={key} className="add-field">
            <span>{t(label)}</span>
            <MultiSelectDropdown label={t(label)} allLabel={t(all)} value={view[key]} onChange={(value) => set({ [key]: value })} options={options} />
          </div>
        ))}
        <label className="add-field">
          <span>{t('collection.fDecks')}</span>
          <select className="select-control" value={view.deckFilter} onChange={(e) => set({ deckFilter: e.target.value })}>
            <option value="">{t('collection.deckAny')}</option>
            <option value="in">{t('collection.deckIn')}</option>
            <option value="none">{t('collection.deckNone')}</option>
          </select>
        </label>
        {numbers.map(([key, label, type = 'number']) => (
          <label key={key} className="add-field">
            <span>{t(label)}</span>
            <input type={type} className="input-control" value={view[key]} onChange={(e) => set({ [key]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="cards-ticks">
        {tick('tradeOnly', 'collection.tradeOnly')}
        {tick('favoriteOnly', 'collection.favoritesOnly')}
        {tick('duplicatesOnly', 'collection.duplicatesOnly', 'collection.duplicatesOnlyHint')}
        {tick('sparesOnly', 'collection.sparesOnly', 'collection.sparesOnlyHint')}
        {tick('notCheckedOutOnly', 'collection.notInCheckedOutDeck')}
      </div>
      <div className="cards-ticks">
        {tick('stackCards', 'collection.stackDuplicates')}
        {view.stackCards && tick('stackByCondition', 'collection.splitByCondition')}
        {view.stackCards && tick('stackByPrinting', 'collection.splitByPrinting')}
      </div>
    </div>
  );
}
