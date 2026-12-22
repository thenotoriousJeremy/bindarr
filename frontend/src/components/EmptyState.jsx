import './EmptyState.css';

// A screen or list with nothing to show: what it is for, and the next step as a
// button. `icon` is an icon component, `title` and `body` are already translated,
// and the buttons are the children, the main one first.
export default function EmptyState({ icon: Icon, title, body, children }) {
  return (
    <div className="glass-panel empty-state">
      {Icon && <Icon size={48} className="empty-state-icon" aria-hidden="true" />}
      <h2 className="empty-state-title">{title}</h2>
      {body && <p className="empty-state-body">{body}</p>}
      {children && <div className="empty-state-actions">{children}</div>}
    </div>
  );
}
