import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { SortBuilder, FilterBuilder } from '../SortFilterBuilder';
import PageColumnsSelect from '../PageColumnsSelect';
import SortChoice from './SortChoice';
import ContainerGame from './ContainerGame';
import Modal from '../Modal';
import { LEGACY_GAME } from '../../utils/games';
import { useT } from '../../utils/i18n';
import { fillParts } from '../../utils/translate';
import { getLanguagesForGame, langLabel } from '../../utils/languages';
import { useSetsIn } from '../../utils/useSetsIn';

// The container's editors: its own settings, one row/page's filing rules, and
// the "apply this capacity to every row?" question. Drafts and the save
// handlers live in LocationManager; these only render them.

// Per-compartment filing-rule editor.
export function CompartmentRulesModal({ rulesComp, setRulesComp, isBinderType, compRuleDraft, setCompRuleDraft, setsList, filterFieldOptions, saveCompartmentRules, game }) {
  const { t } = useT();
  const [first] = useState(() => JSON.stringify(compRuleDraft));
  return (
    <Modal onClose={() => setRulesComp(null)} dirty={JSON.stringify(compRuleDraft) !== first} label={t('loc.compartmentRulesTitle', { name: rulesComp.display_label })} closeOnBackdrop={false}
      className="glass-panel" style={{ width: '480px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem', background: 'var(--bg-secondary)' }}>
        <h3 style={{ margin: 0 }}>{t('loc.compartmentRulesTitle', { name: rulesComp.display_label })}</h3>
        {!compRuleDraft.length && (
          <p style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', margin: 0 }}>
            {t(isBinderType ? 'loc.compartmentRulesHintPage' : 'loc.compartmentRulesHintRow')}
          </p>
        )}
        <FilterBuilder bare value={compRuleDraft} onChange={setCompRuleDraft} setsList={setsList} fieldOptions={filterFieldOptions} game={game} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.5rem' }}>
          <button className="btn btn-secondary" onClick={() => setRulesComp(null)}>{t('common.cancel')}</button>
          <button className="btn btn-primary" onClick={saveCompartmentRules}>{t('common.save')}</button>
        </div>
    </Modal>
  );
}

export function CapacitySyncModal({ capacityUpdatePending, setCapacityUpdatePending, handleSetCapacity }) {
  const { t } = useT();
  return (
    <Modal onClose={() => setCapacityUpdatePending(null)} label={t('loc.syncCapacity')} closeOnBackdrop={false}
      className="glass-panel" style={{ width: '400px', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem', background: 'var(--bg-secondary)' }}>
        <h3 style={{ margin: 0 }}>{t('loc.syncCapacity')}</h3>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0 }}>
          {fillParts(t('loc.syncCapacityPrompt'), { capacity: <strong key="capacity">{capacityUpdatePending.capacity}</strong> })}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
          <button className="btn btn-secondary" onClick={() => { handleSetCapacity(capacityUpdatePending.id, capacityUpdatePending.capacity, false); setCapacityUpdatePending(null); }}>{t('loc.justThisOne')}</button>
          <button className="btn btn-primary" onClick={() => { handleSetCapacity(capacityUpdatePending.id, capacityUpdatePending.capacity, true); setCapacityUpdatePending(null); }}>{t('loc.applyToAll')}</button>
        </div>
    </Modal>
  );
}

const FIELD = { display: 'flex', flexDirection: 'column', gap: '0.15rem', fontSize: '0.65rem', color: 'var(--text-secondary)', minWidth: 0 };
const CONTROL = { fontSize: '0.75rem', padding: '0.3rem' };

// One set of a binder with fixed slots. Pokémon sets differ by language, so the language
// says which list the set is picked from.
function FixedSlotRow({ row, game, setsList, onChange, onRemove }) {
  const { t } = useT();
  const pokemon = game === 'pokemon' || (game === 'any' && setsList.some(s => s.game === 'pokemon'));
  const lang = row.lang || 'en';
  const sets = useSetsIn(pokemon ? lang : 'en', setsList);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
      <div style={{ display: 'grid', gridTemplateColumns: pokemon ? '8rem minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: '0.35rem' }}>
        {pokemon && (
          <label style={FIELD}>
            {t('filter.field.language')}
            <select className="select-control" value={lang} onChange={(e) => onChange({ lang: e.target.value, set_id: '' })} style={CONTROL}>
              {getLanguagesForGame('pokemon').map(l => <option key={l.code} value={l.code}>{langLabel(l.code)}</option>)}
            </select>
          </label>
        )}
        <label style={FIELD}>
          {t('panel.set')}
          <select className="select-control" value={row.set_id} onChange={(e) => onChange({ set_id: e.target.value })} style={CONTROL}>
            <option value="">—</option>
            {/* A saved set that is not listed (another game's, or gone from the catalogue) still shows, rather than reading as unset. */}
            {row.set_id && !sets.some(s => s.id === row.set_id) && <option value={row.set_id}>{row.set_id}</option>}
            {sets
              .filter(s => game === 'any' || s.game === game || s.id === row.set_id)
              .map(s => <option key={s.id} value={s.id}>{s.name} ({s.ptcgo_code || s.id})</option>)}
          </select>
        </label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto', gap: '0.35rem', alignItems: 'end' }}>
        <label style={FIELD}>
          {t('loc.fixedSlotsStart')}
          <input type="number" min="1" className="input-control" value={row.start_slot} onChange={(e) => onChange({ start_slot: e.target.value })} style={CONTROL} />
        </label>
        <label style={FIELD}>
          {t('loc.fixedSlotsMax')}
          <input type="number" min="1" className="input-control" value={row.max_number} placeholder={t('loc.fixedSlotsNoMax')} onChange={(e) => onChange({ max_number: e.target.value })} style={CONTROL} />
        </label>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onRemove} title={t('loc.fixedSlotsRemove')} aria-label={t('loc.fixedSlotsRemove')} style={{ width: '28px', height: '28px', padding: 0 }}>
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

// `cards` are the container's own, for how many a change of its game would send away.
export default function ContainerSettingsModal({
  selectedLoc, cards, isBinderType, setsList, filterFieldOptions,
  nameDraft, setNameDraft, countDraft, setCountDraft, capacityDraft, setCapacityDraft,
  columnsDraft, setColumnsDraft, stackingDraft, setStackingDraft, fixedDraft, setFixedDraft,
  sortDraft, setSortDraft, filterDraft, setFilterDraft, gameDraft, setGameDraft,
  setShowRulesModal, saveContainerSettings,
}) {
  const { t } = useT();
  const leaving = gameDraft === 'any' ? 0
    : cards.reduce((n, c) => n + ((c.game || LEGACY_GAME) === gameDraft ? 0 : c.quantity || 1), 0);
  // As it opened: what differs from it now is lost on closing.
  const drafts = JSON.stringify([nameDraft, countDraft, capacityDraft, columnsDraft, stackingDraft, fixedDraft, sortDraft, filterDraft, gameDraft]);
  const [first] = useState(drafts);
  return (
    <Modal onClose={() => setShowRulesModal(false)} dirty={drafts !== first} label={t('settings.title')} closeOnBackdrop={false}
      className="glass-panel" style={{ width: '400px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', overscrollBehavior: 'contain', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem', background: 'var(--bg-secondary)' }}>
        <h3 style={{ margin: 0 }}>{t('settings.title')}</h3>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
          {t('common.name')}
          <input
            className="input-control"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder={selectedLoc.name}
            style={{ padding: '0.35rem 0.5rem', fontSize: '0.9rem' }}
          />
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
            {t(isBinderType ? 'loc.numberOfPages' : 'loc.numberOfRows')}
            <input
              type="number"
              min="1"
              max="500"
              className="input-control"
              value={countDraft}
              onChange={(e) => setCountDraft(e.target.value)}
              style={{ padding: '0.35rem 0.5rem', fontSize: '0.85rem' }}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
            {t(isBinderType ? 'places.pockets' : 'container.row.perLabel')}
            <input
              type="number"
              min="1"
              className="input-control"
              value={capacityDraft}
              onChange={(e) => setCapacityDraft(e.target.value)}
              placeholder={t('loc.varies')}
              style={{ padding: '0.35rem 0.5rem', fontSize: '0.85rem' }}
            />
          </label>
        </div>

        {/* Binders only: a box row is a coverflow, it has no pocket grid. */}
        {isBinderType && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
            {t('loc.pageColumns')}
            <PageColumnsSelect
              value={columnsDraft}
              onChange={setColumnsDraft}
              capacity={capacityDraft}
              style={{ padding: '0.35rem 0.5rem', fontSize: '0.85rem' }}
            />
          </label>
        )}

        {/* Binders only: a box row shows its cards in a coverflow, where a
            shared slot has nothing to show — the pocket grid is what makes a
            stack visible. */}
        {isBinderType && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
            <input
              type="checkbox"
              id="allowStackingOpt"
              checked={stackingDraft}
              onChange={(e) => setStackingDraft(e.target.checked)}
              style={{ width: '16px', height: '16px', cursor: 'pointer', marginTop: '0.1rem', flexShrink: 0 }}
            />
            <label htmlFor="allowStackingOpt" style={{ cursor: 'pointer', margin: 0, fontSize: '0.75rem', color: 'var(--text-primary)', lineHeight: 1.35 }}>
              <strong>{t('loc.allowStacking')}</strong>
            </label>
          </div>
        )}

        {isBinderType && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
              <input
                type="checkbox"
                id="fixedSlotsOpt"
                checked={!!fixedDraft}
                onChange={(e) => setFixedDraft(e.target.checked ? [{ set_id: '', start_slot: 1, max_number: '' }] : null)}
                style={{ width: '16px', height: '16px', cursor: 'pointer', marginTop: '0.1rem', flexShrink: 0 }}
              />
              <label htmlFor="fixedSlotsOpt" style={{ cursor: 'pointer', margin: 0, fontSize: '0.75rem', color: 'var(--text-primary)', lineHeight: 1.35 }}>
                <strong>{t('loc.fixedSlots')}</strong>
                <span style={{ display: 'block', color: 'var(--text-muted)', fontSize: '0.7rem' }}>
                  {t('loc.fixedSlotsHint')}
                </span>
              </label>
            </div>
            {fixedDraft && (
              <>
                {fixedDraft.map((row, i) => (
                  <FixedSlotRow
                    key={i}
                    row={row}
                    game={gameDraft}
                    setsList={setsList}
                    onChange={(patch) => setFixedDraft(fixedDraft.map((r, j) => (j === i ? { ...r, ...patch } : r)))}
                    onRemove={() => setFixedDraft(fixedDraft.filter((_, j) => j !== i))}
                  />
                ))}
                <button type="button" className="btn btn-secondary" onClick={() => setFixedDraft([...fixedDraft, { set_id: '', start_slot: 1, max_number: '' }])} style={{ alignSelf: 'flex-start', fontSize: '0.72rem', padding: '0.25rem 0.5rem' }}>
                  <Plus size={12} /> {t('loc.fixedSlotsAdd')}
                </button>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.68rem', lineHeight: 1.35 }}>{t('loc.fixedSlotsOverflow')}</span>
              </>
            )}
          </div>
        )}

        <div style={{ background: 'var(--surface-1)', borderRadius: 'var(--radius-sm)', padding: '0.4rem 0.55rem', fontSize: '0.72rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {/* Label only: the count sits in the value beside it. */}
          <span style={{ color: 'var(--text-muted)' }}>{t(selectedLoc.allow_stacking ? 'loc.slotsUsedLabel' : 'nav.cards')}</span>
          <strong style={{ fontSize: '0.9rem', color: 'var(--text-strong)' }}>{selectedLoc.total_cards || 0}/{selectedLoc.total_capacity || 0}</strong>
        </div>

        {selectedLoc.total_cards > 0 && (
          <div style={{ background: 'rgba(255, 170, 0, 0.1)', border: '1px solid #d97706', padding: '0.6rem 0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.72rem', color: 'var(--text-primary)', lineHeight: 1.4 }}>
            <strong>{t('loc.reorganizeWarningTitle')}</strong>
            <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.1rem' }}>
              <li>{t('loc.ruleNoteResort')}</li>
              <li>{t('loc.ruleNoteFilter')}</li>
              <li>{t('loc.ruleNoteRemoved')}</li>
            </ul>
          </div>
        )}

        {isBinderType ? <SortChoice value={sortDraft} onChange={setSortDraft} /> : (
          <>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
              {t('loc.sortHint')}
            </span>
            <SortBuilder value={sortDraft} onChange={setSortDraft} />
          </>
        )}
        <FilterBuilder value={filterDraft} onChange={setFilterDraft} setsList={setsList} fieldOptions={filterFieldOptions} game={gameDraft} />
        <ContainerGame value={gameDraft} onChange={setGameDraft} leaving={leaving} />

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
          <button className="btn btn-secondary" onClick={() => setShowRulesModal(false)}>{t('common.cancel')}</button>
          <button className="btn btn-primary" onClick={saveContainerSettings}>{t('common.save')}</button>
        </div>
    </Modal>
  );
}
