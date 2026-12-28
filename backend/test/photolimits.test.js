// Pictures somebody sends: only photos and pictures, none larger than a camera makes them,
// and the way up they were taken.
const path = require('path');
const os = require('os');
const fs = require('fs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-photolimits-'));
process.env.DB_PATH = path.join(dir, 'test.db');

const assert = require('assert');
const sharp = require('sharp');
const cardArt = require('../src/cardArt');
const cvScan = require('../src/cvScan');
const db = require('../src/db');

const picture = (width, height) => sharp({ create: { width, height, channels: 3, background: '#c33' } });

async function main() {
  const saved = await cardArt.save('photo-1', await picture(40, 60).png().toBuffer());
  assert.strictEqual(saved.width, 40);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"><rect width="40" height="60"/></svg>');
  await assert.rejects(cardArt.save('photo-2', svg), /Not a readable image/);
  // 90 megapixels in a few kilobytes.
  const huge = await picture(10000, 9000).png({ compressionLevel: 9 }).toBuffer();
  await assert.rejects(cardArt.save('photo-3', huge), /pixel limit/i);
  assert.deepStrictEqual(['photo-2', 'photo-3'].map(cardArt.isUserArt), [false, false]);

  // A scan: red above, blue below, stored on its side as a phone does.
  const upright = await sharp({ create: { width: 60, height: 80, channels: 3, background: '#f00' } })
    .composite([{ input: await sharp({ create: { width: 60, height: 40, channels: 3, background: '#00f' } }).png().toBuffer(), top: 40, left: 0 }]).png().toBuffer();
  const onItsSide = await sharp(upright).rotate(270).withMetadata({ orientation: 6 }).jpeg({ quality: 100 }).toBuffer();
  const noCard = { run: async () => ({ corners: { data: [0, 0, 1, 0, 1, 1, 0, 1] }, sharpness: { data: [0] } }) };
  const { rgb } = await cvScan.detectAndDewarp(noCard, onItsSide);
  const last = rgb.length - 3;
  assert.ok(rgb[0] > 200 && rgb[2] < 60, 'red is above');
  assert.ok(rgb[last] < 60 && rgb[last + 2] > 200, 'and blue below');
  await assert.rejects(cvScan.detectAndDewarp(noCard, svg), /not a photo/);
  await assert.rejects(cvScan.detectAndDewarp(noCard, huge), /pixel limit/i);
  console.log('photolimits.test.js OK');
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => db.dbConnection.close(() => fs.rmSync(dir, { recursive: true, force: true })));
