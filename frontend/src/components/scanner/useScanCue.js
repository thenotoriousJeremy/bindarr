import { useCallback, useEffect, useRef, useState } from 'react';

// What a scan is told by, at once: a click, a short buzz on a phone and a flash when the
// photo is taken, so that the card can be moved before the answer is there; a low tone and
// a red frame when it came to nothing. [flash, signal(kind), rise(ms)], `kind` and `flash` being
// 'capture' or 'error'. Before it, while the timer runs, a tone rises to that click (rise). The sound is made here, not loaded, and stays away where the browser
// lets none be made.
const CUES = {
  capture: { ms: 400, wave: 'square', hz: 660, seconds: 0.05, buzz: 30 },
  error: { ms: 1500, wave: 'sine', hz: 300, seconds: 0.15 },
};

export function useScanCue() {
  const [flash, setFlash] = useState(null);
  const context = useRef(null);
  const timer = useRef(null);
  const rising = useRef(null);  // stops the tone of the timer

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

  // A tone that climbs two octaves in `ms`, and stays up there until it is stopped: the photo
  // waits for the next look at the card. rise(0) stops it.
  const rise = useCallback((ms) => {
    try { rising.current?.(); } catch { /* the sound is gone already */ }
    rising.current = null;
    if (!ms) return;
    try {
      const ctx = sound();
      // Not made up for later: it would no longer end with the photo.
      if (!ctx || ctx.state !== 'running') return;
      const tone = ctx.createOscillator();
      const volume = ctx.createGain();
      const now = ctx.currentTime;
      const top = now + ms / 1000;
      tone.type = 'sine';
      tone.frequency.setValueAtTime(220, now);
      tone.frequency.exponentialRampToValueAtTime(880, top);
      volume.gain.setValueAtTime(0.0001, now);
      volume.gain.exponentialRampToValueAtTime(0.02, now + 0.05);
      volume.gain.exponentialRampToValueAtTime(0.12, top);
      tone.connect(volume);
      volume.connect(ctx.destination);
      tone.start(now);
      tone.stop(top + 1.5); // the camera stood still, or the card is never held still
      rising.current = () => {
        // Faded in a moment, for a tone that is cut off crackles.
        const loud = volume.gain.value;
        volume.gain.cancelScheduledValues(ctx.currentTime);
        volume.gain.setValueAtTime(loud, ctx.currentTime);
        volume.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
        tone.stop(ctx.currentTime + 0.06);
      };
    } catch { /* no sound: the number still says it */ }
  }, []);

  return [flash, signal, rise];
}
