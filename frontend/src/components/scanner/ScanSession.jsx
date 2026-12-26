import { PackageOpen, X } from 'lucide-react';
import AddedList, { AddedTotal } from '../add/AddedList';
import CardImage from '../CardImage';
import Modal from '../Modal';
import { ScanQuestion } from './ScanNote';
import { priceText } from '../../utils/formatPrice';
import { useT } from '../../utils/i18n';

// The cards scanned since the scanner was last finished with: what needs a look first, then
// what went in, then where it all goes. `session` is useScanSession's. On a phone it is
// behind the tray under the camera (ScanTray), as a sheet: `onClose`.
export function ScanList({ session, boxes, offline, onChoose, onOpen, onDone, onOpenBox, onClose }) {
  const { t } = useT();
  const { rows, questions, values, waiting, box } = session;
  return (
    <>
      <div className="add-panel-head">
        <h3>{t('scan.session')}</h3>
        <span role="status" className="add-waiting">
          {waiting > 0 && <span className="spinner finder-spinner" />}
          <AddedTotal rows={rows} values={values} />
        </span>
        {onClose && <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>}
      </div>
      {session.unit ? (
        <p className="scan-from">
          <span>
            {t('sealed.scanningFrom', { name: session.unit.name })}
            {session.unit.price != null && <small>{t('box.shared', { price: priceText(session.unit.price) })}</small>}
          </span>
          <button type="button" className="finder-link" onClick={session.leaveUnit}>{t('common.stop')}</button>
        </p>
      ) : (
        <p className="scan-from">
          <button type="button" className="finder-link" disabled={offline} onClick={onOpenBox}><PackageOpen size={16} aria-hidden="true" /> {t('box.open')}</button>
        </p>
      )}
      <div className="scan-rows">
        {questions.map(q => <ScanQuestion key={q.id} question={q} onChoose={onChoose} onAnswer={session.answer} disabled={offline} />)}
        {rows.length > 0 && <AddedList rows={rows} values={values} onLess={session.addLess} onMore={session.addMore} onOpen={onOpen} disabled={offline} />}
        {!rows.length && !questions.length && <p className="add-hint">{t('scan.sessionEmpty')}</p>}
      </div>
      <div className="scan-foot">
        <label className="add-field">
          <span>{t('add.where')}</span>
          <select className="select-control" value={box ? box.id : ''} disabled={offline} onChange={(e) => session.chooseBox(boxes.find(l => String(l.id) === e.target.value) || null)}>
            <option value="">{t('cards.unsorted')}</option>
            {boxes.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-primary" onClick={onDone} disabled={!rows.length && !waiting}>{t('common.done')}</button>
      </div>
    </>
  );
}

export function ScanSheet({ onClose, ...props }) {
  const { t } = useT();
  return (
    <Modal onClose={onClose} label={t('scan.session')} overlayClassName="modal-overlay modal-overlay--sheet" className="scan-sheet">
      <ScanList {...props} onClose={onClose} />
    </Modal>
  );
}

// Under the camera on a phone: the last cards, what they come to, and what needs a look,
// or before the first card `how` it goes. It opens the list.
export function ScanTray({ session, how, offline, onOpen, onDone, onOpenBox }) {
  const { t } = useT();
  const { rows, questions, values, waiting } = session;
  const some = rows.length > 0 || questions.length > 0;
  return (
    <div className="scan-tray">
      <button type="button" className="scan-tray-open" onClick={onOpen} title={t('scan.openList')}>
        {some && <span className="scan-pics">{rows.slice(0, 3).map(row => <CardImage key={row.key} card={row.card} alt="" />)}</span>}
        <span>
          {rows.length > 0 && <b><AddedTotal rows={rows} values={values} /></b>}
          {questions.length > 0 && <small>{t('scan.needLook', { count: questions.length })}</small>}
          {!some && how}
          {session.unit && <small>{t('sealed.scanningFrom', { name: session.unit.name })}</small>}
        </span>
      </button>
      {/* Before the first card there is room for it here; after that it is in the list. */}
      {!some && !waiting && !session.unit && (
        <button type="button" className="finder-chip" disabled={offline} onClick={onOpenBox}><PackageOpen size={16} aria-hidden="true" /> {t('box.open')}</button>
      )}
      {(rows.length > 0 || waiting > 0) && <button type="button" className="btn btn-primary" onClick={onDone}>{t('common.done')}</button>}
    </div>
  );
}
