// A provider request that is tried again from inside the first one (tcgApi.js's retry), in a
// background job on the phone: it must not wait for the request it is part of.
// Run: `node test/nestedaway.test.js`
const assert = require('assert');
const { loadEmbedded } = require('./deviceHarness');

(async () => {
  const phone = loadEmbedded('nestedaway');
  try {
    await phone.embedded.start({ background: false });
    const { tcgClient } = require('../src/tcgApi');
    let tries = 0;
    const adapter = async (config) => {
      const status = ++tries === 1 ? 503 : 200;
      const response = { status, statusText: '', data: { ok: true }, headers: {}, config };
      if (status === 503) throw Object.assign(new Error('down'), { config, response, isAxiosError: true });
      return response;
    };
    const late = new Promise((resolve, reject) => { setTimeout(() => reject(new Error('the job never ended')), 5000); });
    const done = phone.embedded.background('a job', async () => (await tcgClient.get('/cards', { adapter })).status);
    assert.strictEqual(await Promise.race([done, late]), 200);
    assert.strictEqual(tries, 2);
    console.log('nestedaway: ok');
  } finally {
    await phone.cleanup?.();
  }
})().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
