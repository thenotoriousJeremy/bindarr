// Tuning constants shared by CameraScanner and its hooks. Values and the
// measurements behind them are unchanged from when they lived in the component.
// Centered card-shaped guide box, styled in CSS (.scan-card-guide): card ratio
// with margin, centered by the overlay's flex. The crop maps the box's on-screen
// rect (getBoundingClientRect) into the frame, so its size is driven by CSS.
// Confidence gates for the server match. When ORB geometric verification ran
// (verified=true), gate on inlier count; otherwise on CLIP cosine similarity.
// Below the gate the scan shows the candidates for manual selection.
export const SCAN_MATCH_MIN_SCORE = 0.55;
export const SCAN_MATCH_MIN_INLIERS = 12;
// Minimum cosine gap between the top two embedding matches. Below it the model
// is saying "one of these", not "this one", and the picker is the right answer.
export const SCAN_MATCH_MIN_MARGIN = 0.02;
// Margin around the guide box when cropping. The box is an aim hint and a card
// can overhang it, so the crop runs slightly wider than the box itself.
export const CROP_PAD = 0.05;
// milo's input, and so the size of the crop the client uploads. Must match
// cvScan's EMBED_SIZE — the catalog was embedded at this size.
export const EMBED_SIZE = 448;
// How still the corners must be, in normalised units, to count a frame as steady.
export const STEADY_DRIFT = 0.012;
// Consecutive steady frames before auto-capture will fire.
export const STEADY_FRAMES_NEEDED = 3;   // default; adjustable in the camera's panel
// How much of the guide crop the detected card must cover before auto-scan will
// take the picture. This was 0.7 against the contour detector, where `fill` meant
// how solidly a quad filled its own contour and a good detection scored ~0.9.
// Cornelius has no contour, so `fill` is now the quad's area as a fraction of the
// crop — a DIFFERENT quantity with a lower ceiling: the crop runs CROP_PAD wider
// than the guide box on each side, so a card aligned perfectly with the box tops
// out near 0.83. Carrying 0.7 across would have demanded near-perfect framing.
// Measured: card small in the frame scores 0.076, so this still rejects that by
// a wide margin. The real "there is no card" case is handled by `none`, not here.
export const MIN_FILL = 0.55;            // default; adjustable in the camera's panel
// How wide a photo is sent when the card could not be cut out of it here. Not less than 800:
// the exact printing was right for 91% of cards 420 px wide, and for 76% of those of 250.
export const UPLOAD_WIDTH = { quick: 800, careful: 1280 };
