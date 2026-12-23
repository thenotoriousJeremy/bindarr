import { useState } from 'react';
import { Ellipsis, X } from 'lucide-react';
import { SortBuilder, FilterBuilder } from './SortFilterBuilder';
import PageColumnsSelect from './PageColumnsSelect';
import ContainerGame from './storage/ContainerGame';
import PlaceIcon from './storage/PlaceIcon';
import { isBinderType, containerTypeKey } from '../utils/cardOptions';
import Modal from './Modal';
import { showGamePicker } from '../utils/games';
import { currentGame } from '../utils/currentGame';
import { SORT_PRESETS, presetOf } from '../utils/sortPresets';
import { useT } from '../utils/i18n';

// What can be made, and how it is laid out unless its owner says otherwise. Mirrors
// defaultCompartmentPlan in backend/src/routes/collection.js. A tile that stands for
// several types asks which. The types are the values stored in the database and stay
// English; their names are under containerTypeKey(type).
const KINDS = [
  { key: 'binder', types: ['Binder'] },
  { key: 'box', types: ['Box'] },
  { key: 'toploaders', types: ['Toploader Box', 'Toploader Binder'] },
  { key: 'slabs', types: ['Graded Slab Box'] },
  { key: 'deck', types: ['Deck Box'] },
  { key: 'misc', types: ['Other', 'Tin / Case', 'Display Shelf / Stand'] },
];
const PLANS = {
  Binder: [10, 9], 'Toploader Binder': [8, 4], Box: [2, 400], 'Toploader Box': [1, 100], 'Graded Slab Box': [1, 40],
  'Display Shelf / Stand': [1, 10], 'Deck Box': [1, 60], 'Tin / Case': [1, 200], Other: [1, 500],
};
const POCKETS = [4, 8, 9, 12, 16, 18];

const whole = (value) => Math.max(1, parseInt(value, 10) || 1);

// A new binder or box, on one form.
export default function CreateContainerModal({ onClose, onCreate, setsList = [], filterFieldOptions = {} }) {
  const { t } = useT();
  const [type, setType] = useState('Binder');
  const [name, setName] = useState('');
  // Made in one game, it is for that game's cards.
  const [game, setGame] = useState(() => (showGamePicker() && currentGame()) || 'any');
  const [count, setCount] = useState(PLANS.Binder[0]);
  const [capacity, setCapacity] = useState(PLANS.Binder[1]);
  // Binder page width: '' = automatic from the capacity.
  const [columns, setColumns] = useState('');
  const [sort, setSort] = useState([]);
  const [ownSort, setOwnSort] = useState(false);
  const [rules, setRules] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const kind = KINDS.find(k => k.types.includes(type));
  const binder = isBinderType(type);
  const part = binder ? 'page' : 'row';
  const typeName = (value) => t(`container.type.${containerTypeKey(value)}`);
  const pickType = (next) => {
    if (next === type) return;
    setType(next);
    setCount(PLANS[next][0]);
    setCapacity(PLANS[next][1]);
    setColumns('');
  };
  const pickSort = (key) => {
    setOwnSort(key === 'own');
    if (key !== 'own') setSort(SORT_PRESETS[key]);
    else if (!sort.length) setSort(SORT_PRESETS.set);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (submitting || !name.trim()) return;
    setSubmitting(true);
    await onCreate({
      name: name.trim(),
      type,
      game,
      compartmentPlan: { count: whole(count), capacity: whole(capacity) },
      sort_order: sort.length > 0 ? JSON.stringify(sort) : 'custom',
      rule_type: rules.length > 0 ? 'compound' : 'any',
      rule_config: rules.length > 0 ? JSON.stringify({ rules }) : null,
      page_columns: binder && columns !== '' ? parseInt(columns, 10) : null,
    });
    setSubmitting(false);
  };

  return (
    <Modal onClose={onClose} label={t('places.new')} closeOnBackdrop={false} className="glass-panel new-place">
      <form onSubmit={submit}>
        <header>
          <h3>{t('places.new')}</h3>
          <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
        </header>

        <div className="new-kinds" role="group" aria-label={t('container.step.type')}>
          {KINDS.map(k => (
            <button key={k.key} type="button" aria-pressed={k === kind} title={t(`container.blurb.${containerTypeKey(k.types[0])}`)} onClick={() => k !== kind && pickType(k.types[0])}>
              {k.key === 'misc' ? <Ellipsis size={24} aria-hidden="true" /> : <PlaceIcon type={k.types[0]} />}
              <span>{t(`places.kind.${k.key}`)}</span>
            </button>
          ))}
        </div>

        <div className="new-fields">
          {kind.types.length > 1 && (
            <label>{t('container.step.type')}
              <select className="select-control" value={type} onChange={(e) => pickType(e.target.value)}>{kind.types.map(value => <option key={value} value={value}>{typeName(value)}</option>)}</select>
            </label>
          )}
          <label className="new-name">{t('container.name')}
            <input className="input-control" data-autofocus required maxLength={100} placeholder={t('container.namePlaceholder', { type: typeName(type) })} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>{t(`container.${part}.label`)}
            <input type="number" min="1" className="input-control" value={count} onChange={(e) => setCount(e.target.value)} />
          </label>
          <label>{t(binder ? 'places.pockets' : 'container.row.perLabel')}
            <input type="number" min="1" className="input-control" list={binder ? 'pocket-pages' : undefined} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
            <datalist id="pocket-pages">{POCKETS.map(n => <option key={n} value={n} />)}</datalist>
          </label>
          {binder && <label htmlFor="newContainerColumns">{t('loc.pageColumns')}<PageColumnsSelect id="newContainerColumns" value={columns} onChange={setColumns} capacity={capacity} /></label>}
        </div>
        <p className="home-note">{t(`container.${part}.summary`, { count: parseInt(count, 10) || 0, capacity: parseInt(capacity, 10) || 0, total: (parseInt(count, 10) || 0) * (parseInt(capacity, 10) || 0) })}</p>

        <div className="new-fields">
          <label className="new-sort">{t('places.keepSorted')}
            <select className="select-control" value={ownSort ? 'own' : presetOf(sort)} onChange={(e) => pickSort(e.target.value)}>
              {Object.keys(SORT_PRESETS).map(key => <option key={key} value={key}>{key === 'none' ? t(binder ? 'loc.keepPockets' : 'places.sort.none') : t(`places.sort.${key}`)}</option>)}
              <option value="own">{t('places.sort.own')}</option>
            </select>
          </label>
        </div>
        {binder && <p className="home-note">{t(sort.length ? 'loc.sortAutomaticallyHint' : 'loc.keepPocketsHint')}</p>}
        {ownSort && <SortBuilder value={sort} onChange={setSort} />}

        <fieldset>
          <legend>{t('places.whatGoesIn')}</legend>
          {!rules.length && <p className="home-note">{t('places.anyCard')}</p>}
          <FilterBuilder bare value={rules} onChange={setRules} setsList={setsList} fieldOptions={filterFieldOptions} />
        </fieldset>
        <ContainerGame value={game} onChange={setGame} />

        <footer>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={submitting || !name.trim()}>{t(submitting ? 'container.creating' : 'places.make')}</button>
        </footer>
      </form>
    </Modal>
  );
}
