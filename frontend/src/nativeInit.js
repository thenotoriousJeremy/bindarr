// Native shell setup (Capacitor). On Android the WebView renders edge-to-edge
// under the status bar and does NOT populate env(safe-area-inset-top), so the
// app collided with the status icons. Reserve space for the bar (overlay:false)
// and give it the header's color in the look that is on (looks.css). No-op on web; iOS uses the CSS
// safe-area insets and ignores the Android-only calls (errors swallowed).
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { contrastRatio } from './utils/contrast.js';


function applyStatusBar() {
  const color = getComputedStyle(document.documentElement).getPropertyValue('--head-bg').trim() || '#000000';
  StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
  StatusBar.setStyle({ style: contrastRatio('#ffffff', color) < 3 ? Style.Light : Style.Dark }).catch(() => {});
  StatusBar.setBackgroundColor({ color }).catch(() => {});
}

if (Capacitor.isNativePlatform()) {
  applyStatusBar();
  // Again with every change of look (utils/look.js).
  new MutationObserver(applyStatusBar).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
}
