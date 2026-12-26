// Test-only (deviceAssets.test.js): the parts of Capacitor that device mode's files use, with
// the phone's file system and downloads in memory. Stands in for @capacitor/core,
// @capacitor/filesystem, @capacitor/file-transfer and @capacitor-community/sqlite.
export const files = new Map();    // "DIRECTORY/path" -> Uint8Array
export const served = new Map();   // url -> Uint8Array, what there is to download
export const sql = [];             // what reached the SQLite plugin

const key = ({ path, directory }) => `${directory}/${path}`;
const need = (options) => {
  if (!files.has(key(options))) throw new Error(`no file ${key(options)}`);
  return files.get(key(options));
};
const under = (options) => [...files.keys()].filter(k => k.startsWith(`${key(options)}/`));

export const Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', convertFileSrc: (uri) => uri };
export const Directory = { Data: 'DATA', LibraryNoCloud: 'NOCLOUD', Cache: 'CACHE' };
export const Encoding = { UTF8: 'utf8' };
export const Filesystem = {
  mkdir: async () => {},
  getUri: async (o) => ({ uri: `file:///${key(o)}` }),
  stat: async (o) => ({ size: need(o).length }),
  readFile: async (o) => ({ data: o.encoding ? new TextDecoder().decode(need(o)) : Buffer.from(need(o)).toString('base64') }),
  writeFile: async (o) => { files.set(key(o), new TextEncoder().encode(o.data)); },
  deleteFile: async (o) => { need(o); files.delete(key(o)); },
  readdir: async (o) => ({ files: under(o).map(k => ({ name: k.slice(key(o).length + 1) })) }),
  rmdir: async (o) => { for (const k of under(o)) files.delete(k); },
  rename: async ({ from, to, directory, toDirectory }) => {
    const data = need({ path: from, directory });
    files.delete(`${directory}/${from}`);
    files.set(`${toDirectory}/${to}`, data);
  },
};
export const FileTransfer = {
  addListener: async () => ({ remove() {} }),
  downloadFile: async ({ url, path }) => {
    if (!served.has(url)) throw new Error(`nothing at ${url}`);
    files.set(path.replace('file:///', ''), served.get(url));
  },
};
export const CapacitorSQLite = new Proxy({}, {
  get: (_, call) => async (options = {}) => {
    sql.push([call, options.database, options.statement]);
    if (options.statement === 'PRAGMA page_count') return { values: [{ page_count: 3 }] };
    if (options.statement === 'PRAGMA page_size') return { values: [{ page_size: 4096 }] };
    return { values: [], changes: {} };
  },
});
