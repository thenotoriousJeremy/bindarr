import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { SECTION_TITLES } from './sections';

// Links to the sections: a column beside the page on a wide screen, and on a
// narrow one a single button that opens the list (settings.css).
export default function SectionNav({ sections, current, onJump }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const toggle = useRef(null);

  const jump = (event, id) => {
    // A modified click opens the section in a new tab, as a link should.
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // Replaced, not pushed: Back leaves Settings instead of retracing sections.
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#${id}`);
    setOpen(false);
    onJump(id);
  };

  // Escape closes the phone's list and goes back to its button.
  const onEscape = (event) => {
    if (event.key === 'Escape' && open) { setOpen(false); toggle.current?.focus(); }
  };

  return (
    <nav
      className={`settings-nav${open ? ' settings-nav--open' : ''}`}
      aria-label={t('settings.sections')}
    >
      <button
        ref={toggle}
        type="button"
        className="settings-nav-toggle"
        aria-expanded={open}
        aria-controls="settings-nav-list"
        onClick={() => setOpen(v => !v)}
        onKeyDown={onEscape}
      >
        <span className="settings-nav-label">{t('settings.sections')}</span>
        <span className="settings-nav-current">{t(SECTION_TITLES[current])}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <ul id="settings-nav-list" className="settings-nav-list">
        {sections.map(id => (
          <li key={id}>
            <a href={`#${id}`} aria-current={id === current ? 'location' : undefined} onClick={(event) => jump(event, id)} onKeyDown={onEscape}>
              {t(SECTION_TITLES[id])}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
