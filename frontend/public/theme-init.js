// Apply the look before first paint, so there is no flash of the wrong one: the one that
// was on last (src/utils/look.js, which takes over once the app has loaded), the size of
// the text and less movement.
//
// A file rather than an inline <script> in index.html because the server's
// Content-Security-Policy only runs scripts from the app's own origin
// (backend/src/server.js), and it would block an inline one. index.html loads it with a
// plain blocking <script src> in <head>, which is what still makes it run before the page
// is drawn.
(function () {
  const root = document.documentElement;
  const device = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  root.setAttribute('data-theme', device);
  try {
    const shared = /\/share\//.test(location.pathname);
    const linked = shared && new URLSearchParams(location.search).get('theme');
    const [look, tint] = (linked || (!shared && (localStorage.getItem('look_shown') || localStorage.getItem('theme'))) || device).split(' ');
    root.setAttribute('data-theme', look);
    if (tint) root.setAttribute('data-tint', tint);
    const size = localStorage.getItem('text_size');
    if (size) root.setAttribute('data-text', size);
    if (localStorage.getItem('less_movement')) root.setAttribute('data-still', '');
  } catch { /* private mode / storage blocked: as the device has it */ }
})();
