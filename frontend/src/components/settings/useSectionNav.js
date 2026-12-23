import { useCallback, useEffect, useRef, useState } from 'react';
import { currentSection, sectionFromHash } from './sections';

// The behaviour behind SectionNav: which sections are on the page, which one is
// being read, jumping to one, and following /settings#backup.
//
// rootRef: the element holding the sections, each marked data-section="<id>".
export function useSectionNav({ rootRef, ids, active }) {
  // Sections that have drawn something: notifications stay empty until the
  // server answers, and for good when it cannot.
  const [present, setPresent] = useState(ids);
  const [current, setCurrent] = useState(ids[0]);
  // Where a jump left the page. Until it is scrolled from there, the section
  // jumped to stays the current one, even if it could not reach the top.
  const pinned = useRef(null);
  // The hash last jumped to. Coming back to Settings with the same one (Back
  // from another tab) keeps the place the app restores instead.
  const followed = useRef(null);

  const find = useCallback((id) => rootRef.current?.querySelector(`[data-section="${id}"]`), [rootRef]);

  // Returns false while the section is not there to jump to.
  const goTo = useCallback((id) => {
    const el = find(id);
    if (!el?.childElementCount) return false;
    el.scrollIntoView({ block: 'start' });
    const heading = el.querySelector('h3') || el;
    heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
    pinned.current = window.scrollY;
    followed.current = `#${id}`;
    setCurrent(id);
    return true;
  }, [find]);

  useEffect(() => {
    const root = rootRef.current;
    const update = () => {
      const next = ids.filter(id => find(id)?.childElementCount);
      setPresent(prev => (prev.join() === next.join() ? prev : next));
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [rootRef, ids, find]);

  // A phone's header stays on screen, so sticky things and jump targets have to
  // clear it. Its height depends on the device's status bar.
  useEffect(() => {
    const header = document.querySelector('.app-header');
    if (!header) return undefined;
    const measure = () => {
      const height = getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
      rootRef.current?.style.setProperty('--settings-top', `${height}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [rootRef]);

  useEffect(() => {
    if (!active) return undefined;
    const onScroll = () => {
      if (pinned.current != null && Math.abs(window.scrollY - pinned.current) < 4) return;
      pinned.current = null;
      const tops = [];
      let margin = 0;
      for (const id of ids) {
        const el = find(id);
        if (!el?.childElementCount) continue;
        margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
        tops.push([id, el.getBoundingClientRect().top]);
      }
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const next = currentSection(tops, margin + 16, atEnd && window.scrollY > 0);
      if (next) setCurrent(next);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [active, ids, find]);

  // A section asked for while another page is shown (goToSection in utils/router.js) is
  // jumped to when this one is back, also if it is the one jumped to last.
  useEffect(() => {
    if (active) return undefined;
    const forget = () => { followed.current = null; };
    window.addEventListener('hashchange', forget);
    return () => window.removeEventListener('hashchange', forget);
  }, [active]);

  // /settings#backup: on arriving, and when the address changes. Sections above
  // the target may still be loading, so the jump is repeated for a moment as the
  // page fills in, unless the person has started to use it.
  useEffect(() => {
    if (!active) return undefined;
    let stop = () => {};
    const follow = (event) => {
      stop();
      if (!event && window.location.hash === followed.current) return;
      const id = sectionFromHash(window.location.hash, ids);
      if (!id) return;
      let arrived = goTo(id);
      const observer = new MutationObserver(() => {
        if (!arrived) arrived = goTo(id);
        else { find(id)?.scrollIntoView({ block: 'start' }); pinned.current = window.scrollY; }
      });
      observer.observe(rootRef.current, { childList: true, subtree: true });
      const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
      const timer = setTimeout(() => stop(), 3000);
      stop = () => {
        clearTimeout(timer);
        observer.disconnect();
        events.forEach(name => window.removeEventListener(name, stop));
      };
      events.forEach(name => window.addEventListener(name, stop, { passive: true }));
    };
    follow();
    window.addEventListener('hashchange', follow);
    return () => { stop(); window.removeEventListener('hashchange', follow); };
  }, [active, ids, find, goTo, rootRef]);

  return { present, current, goTo };
}
