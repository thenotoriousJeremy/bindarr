import { useCallback, useEffect, useRef, useState } from 'react';

// What a scan is told by, at once: a click, a short buzz on a phone and a flash when the
// photo is taken, so that the card can be moved before the answer is there; a low tone and
// a red frame when it came to nothing. [flash, signal(kind)], `kind` and `flash` being
// 'capture' or 'error'. The sound is made here, not loaded, and stays away where the browser
// lets none be made.
const CUES = {
  capture: { ms: 400, wave: 'square', hz: 660, seconds: 0.05, buzz: 30 },
  error: { ms: 1500, wave: 'sine', hz: 300, seconds: 0.15 },
};

export function useScanCue() {
  const [flash, setFlash] = useState(null);
  const context = useRef(null);
  const timer = useRef(null);

  // One context for the session. Whatever state it is in but 'running' is silent, and there
  // are more of those than 'suspended': iOS has 'interrupted' (a call, another app's sound).
  const sound = () => {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    context.current = context.current || new Context();
    if (context.current.state !== 'running') context.current.resume().catch(() => {});
    return context.current;
  };

  // The camera starts by itself, and a browser lets a page make a sound only once something
  // on it was pressed: the first press unlocks it.
  useEffect(() => {
    const unlock = () => { try { sound(); } catch { /* no sound */ } };
    document.addEventListener('pointerdown', unlock, { once: true });
    return () => {
      document.removeEventListener('pointerdown', unlock);
      clearTimeout(timer.current);
      const open = context.current;
      context.current = null;
      // A browser allows only a handful of them.
      if (open && open.state !== 'closed') open.close().catch(() => {});
    };
  }, []);

  const signal = useCallback((kind) => {
    const cue = CUES[kind];
    setFlash(kind);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), cue.ms);
    if (cue.buzz && navigator.vibrate) navigator.vibrate(cue.buzz);
    try {
      const ctx = sound();
      if (!ctx) return;
      const play = () => {
        const tone = ctx.createOscillator();
        const volume = ctx.createGain();
        const end = ctx.currentTime + cue.seconds;
        tone.type = cue.wave;
        tone.frequency.value = cue.hz;
        tone.connect(volume);
        volume.connect(ctx.destination);
        volume.gain.setValueAtTime(0.18, ctx.currentTime);
        volume.gain.exponentialRampToValueAtTime(0.0001, end);
        tone.start();
        tone.stop(end);
      };
      // What is scheduled into a context that is not running yet is never heard.
      if (ctx.state === 'running') play();
      else ctx.resume().then(play).catch(() => {});
    } catch { /* no sound: the flash still says it */ }
  }, []);

  return [flash, signal];
}
