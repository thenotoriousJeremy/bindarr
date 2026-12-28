// What an uploaded picture may be: a photo or a picture, not SVG or PDF, which are
// programs to draw one, and no larger than a camera makes them. A few bytes can hold a
// picture of a gigapixel, which would have to be drawn to be read.
'use strict';

const MAX_INPUT_PIXELS = 64 * 1000 * 1000;
const FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'heif', 'avif', 'tiff']);

module.exports = { MAX_INPUT_PIXELS, FORMATS };
