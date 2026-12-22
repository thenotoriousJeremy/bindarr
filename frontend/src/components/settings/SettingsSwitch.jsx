// One on/off setting: its name, a line saying what it does, and the switch
// (.switch-control in index.css).
export default function SettingsSwitch({ label, hint, checked, onChange, disabled }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', background: 'var(--surface-1)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
      <div>
        <div style={{ fontWeight: 700, color: 'var(--text-strong)', fontSize: '0.95rem' }}>{label}</div>
        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{hint}</div>
      </div>
      <label className="switch-control">
        <input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
        <span className={`switch-slider ${checked ? 'active' : ''}`}>
          <span className="switch-knob" />
        </span>
      </label>
    </div>
  );
}
