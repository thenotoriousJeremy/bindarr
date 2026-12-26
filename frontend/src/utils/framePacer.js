// When the live detector looks at the camera's next frame.
//
// One detection at a time, each of the newest frame, and no frame twice. The camera is
// asked for its next frame as one is TAKEN, not once that one is answered, so a frame that
// came in the meantime is looked at right away. Asking after the answer meant waiting for
// the frame after it, which rounded every detection up to whole camera frames: a few ms
// more of work cost another 33, or another 66 in a dim room, where many phones' cameras
// slow to 15 frames a second. The app has a few ms more to do per frame than the web, so it
// was the one to miss the next frame.
//
// `take` starts a detection of what the camera shows now and says whether it could. Each
// one it started is reported with answered(), whatever the answer was.

// Where the browser cannot say when a frame came (no requestVideoFrameCallback): one frame's
// grace after an answer, not a pacing budget. It once ran from the take instead, and drew the
// video several times over during every detection for frames it then threw away, which is most
// of what made the fan spin.
export const DETECT_INTERVAL_MS = 16;
// Nothing to detect yet (video not ready, or nothing left that can answer). Retrying at
// DETECT_INTERVAL_MS would spin at 60Hz doing DOM lookups for nothing.
export const DETECT_IDLE_MS = 150;
// A camera that stops showing frames is looked at again all the same.
export const STALLED_MS = 500;

export function createFramePacer(getVideo, take) {
  let stopped = false;
  let timer;
  let unwatch = null;
  let newer = false;      // the camera has shown a frame since the last one taken
  let inFlight = false;   // a detection is running, and its answer starts the next

  const lookIn = (ms) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(look, ms);
  };

  function look() {
    if (stopped) return;
    clearTimeout(timer);
    unwatch?.();
    unwatch = null;
    newer = false;
    inFlight = take();
    if (!inFlight) { lookIn(DETECT_IDLE_MS); return; }
    const video = getVideo();
    if (!video?.requestVideoFrameCallback) return;
    const id = video.requestVideoFrameCallback(() => {
      unwatch = null;
      newer = true;
      if (!inFlight) look();
    });
    unwatch = () => video.cancelVideoFrameCallback(id);
  }

  return {
    lookIn,
    answered() {
      inFlight = false;
      if (!getVideo()?.requestVideoFrameCallback) lookIn(DETECT_INTERVAL_MS);
      else lookIn(newer ? 0 : STALLED_MS);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      unwatch?.();
      unwatch = null;
    },
  };
}
