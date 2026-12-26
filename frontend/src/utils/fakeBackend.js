// Test-only (deviceAssets.test.js): stands in for device/generated/backend.js, keeping what
// the runtime hands it.
export const seen = { requests: [], driver: null, stopped: 0 };
export default {
  setDriver: (driver) => { seen.driver = driver; },
  start: async () => { await seen.driver.open('bindarr.db'); return { token: 'device-token' }; },
  stop: () => { seen.stopped += 1; },
  setScanSource: () => {},
  scanAssets: { MODELS: [], CATALOGS: [], release: null },
  handle: (request) => {
    seen.requests.push(request);
    return new Promise(resolve => setTimeout(() => resolve({ status: 200, headers: { 'content-type': 'application/json' }, body: '{"ok":true}' }), 5));
  },
};
