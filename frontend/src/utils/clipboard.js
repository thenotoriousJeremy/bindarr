// Put text on the clipboard. False when the browser would not, for the caller to say so.
// A LAN install over plain http has no navigator.clipboard, so there the older way is
// used. It runs before the first await, while the tap that asked still counts.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const before = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');   // no keyboard on a phone
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    try {
      ta.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      ta.remove();
      before?.focus?.({ preventScroll: true });
    }
  }
}
