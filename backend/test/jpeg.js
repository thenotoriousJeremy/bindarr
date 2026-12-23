'use strict';

// A profile picture as far as the server reads one: what it says its size is, and bytes.
const jpeg = (fill, side = 256) => {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8, side >> 8, side & 255, side >> 8, side & 255, 3];
  return `data:image/jpeg;base64,${Buffer.concat([Buffer.from(head), Buffer.from(String(fill).padEnd(300, '.'))]).toString('base64')}`;
};

module.exports = jpeg;
