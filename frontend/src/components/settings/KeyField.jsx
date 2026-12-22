import { useState } from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';

// One secret: what it is called, what it buys you, and where to get one. Three of
// these replaced three near-identical panels, so a fourth provider is a few lines
// rather than another screenful.
//
// Write-only. The server says whether a key is set (`configured`), never what it
// is, so the box is only ever for typing a NEW key, and leaving it empty leaves the
// saved one alone. Clearing is its own button rather than "save an empty box",
// which would make every untouched field a delete.
export default function KeyField({ id, label, hint, link, linkLabel, configured, value, onChange, onClear, disabled, placeholder, t }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="form-group" style={{ marginBottom: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.5rem' }}>
        <label htmlFor={id}>{label}</label>
        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: configured ? 'var(--accent-yellow)' : 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
          {configured && <Check size={12} />}
          {t(configured ? 'settings.keyConfigured' : 'settings.keyNotSet')}
        </span>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
          <input
            id={id}
            type={shown ? 'text' : 'password'}
            autoComplete="off"
            className="input-control settings-key-input"
            placeholder={configured ? t('settings.keyReplacePlaceholder') : placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            disabled={disabled}
            style={{ fontFamily: 'monospace', width: '100%' }}
          />
          <button
            type="button"
            className="settings-key-eye"
            onClick={() => setShown((v) => !v)}
            aria-label={t(shown ? 'settings.hideApiKey' : 'settings.showApiKey')}
            title={t(shown ? 'settings.hideApiKey' : 'settings.showApiKey')}
            style={{ position: 'absolute', right: '0.25rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: 0 }}
          >
            {shown ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        {configured && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClear}
            disabled={disabled}
            style={{ padding: '0.5rem 0.9rem', fontSize: '0.8rem', flexShrink: 0 }}
          >
            {t('settings.keyClear')}
          </button>
        )}
      </div>
      {/* The link carries a whole clause rather than sitting mid-sentence: a
          translator gets two complete units instead of two fragments whose order
          their language may not allow. */}
      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem', lineHeight: 1.45 }}>
        {hint}{' '}
        <a href={link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-yellow)', fontWeight: 600 }}>
          {linkLabel}
        </a>
      </div>
    </div>
  );
}
