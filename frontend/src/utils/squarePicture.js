// A profile picture out of any image file: its middle, square and small, as the text of a
// JPEG data: URL. Drawing it again is also what leaves behind everything else a photo has in
// it, such as where it was taken. The server takes no other kind (backend/src/friends/pictures.js).
const SIDE = 256;
const MAX_CHARS = 40 * 1024;   // what the server accepts
const QUALITIES = [0.9, 0.8, 0.7, 0.55, 0.4, 0.25];

// The square in the middle of a picture: where drawImage takes it from.
export function middleSquare(width, height) {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, side };
}

// The best of these that is small enough; null when none is.
export function bestFit(encode, most = MAX_CHARS) {
  for (const quality of QUALITIES) {
    const text = encode(quality);
    if (text.length <= most) return text;
  }
  return null;
}

// Throws when the file is no picture this browser can read.
export async function squarePicture(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();   // turned the right way up, as its camera meant it
    const { x, y, side } = middleSquare(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIDE;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';   // under a picture with nothing behind it: JPEG would make that black
    ctx.fillRect(0, 0, SIDE, SIDE);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, x, y, side, side, 0, 0, SIDE, SIDE);
    const made = bestFit(quality => canvas.toDataURL('image/jpeg', quality));
    if (!side || !made?.startsWith('data:image/jpeg')) throw new Error('not a picture');
    return made;
  } finally {
    URL.revokeObjectURL(url);
  }
}
