// scripts/prune-onnxruntime.mjs, which the Docker image and the server downloads
// use to drop the other platforms' native libraries. Run against a made-up
// package, never the installed one.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'prune-onnxruntime.mjs');
const TARGETS = ['darwin/arm64', 'linux/arm64', 'linux/x64', 'win32/arm64', 'win32/x64'];
const here = `${process.platform}/${process.arch}`;

// index.js stands in for the real package: it loads only if the folder for this
// machine is still there.
function fakePackage(targets) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-prune-'));
  for (const t of targets) {
    fs.mkdirSync(path.join(dir, 'bin', 'napi-v6', t), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bin', 'napi-v6', t, 'onnxruntime_binding.node'), t);
  }
  fs.writeFileSync(path.join(dir, 'index.js'),
    `require('fs').readFileSync(require('path').join(__dirname, 'bin/napi-v6/${here}/onnxruntime_binding.node'));`);
  return dir;
}
const left = (dir) => TARGETS.filter((t) => fs.existsSync(path.join(dir, 'bin', 'napi-v6', t)));
// Add files to one target's folder, and list what is in it.
const folder = (dir, target) => path.join(dir, 'bin', 'napi-v6', target);
const put = (dir, target, files) => { for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder(dir, target), name), text); };
const inside = (dir, target) => fs.readdirSync(folder(dir, target)).sort();
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const made = [];
const make = (targets) => { const d = fakePackage(targets); made.push(d); return d; };

try {
  // Another target than this machine's: only that folder stays.
  for (const target of ['linux/arm64', 'win32/x64']) {
    const dir = make(TARGETS);
    const res = run(dir, ...target.split('/'));
    assert.strictEqual(res.status, 0, res.stderr);
    assert.deepStrictEqual(left(dir), [target]);
    assert.ok(!fs.existsSync(path.join(dir, 'bin', 'napi-v6', 'darwin')), 'empty platform folders go too');
  }

  // Windows: the libraries for the GPU go too, the scanner's own stays.
  const win = make(TARGETS);
  put(win, 'win32/x64', { 'onnxruntime.dll': 'ort', 'DirectML.dll': 'gpu', 'dxcompiler.dll': 'gpu' });
  assert.strictEqual(run(win, 'win32', 'x64').status, 0);
  assert.deepStrictEqual(inside(win, 'win32/x64'), ['onnxruntime.dll', 'onnxruntime_binding.node']);
  // None of Bindarr's sessions may ask for the GPU: a download no longer has it.
  const src = path.join(__dirname, '..', 'src');
  const asking = fs.readdirSync(src, { recursive: true }).filter((f) => /\.m?js$/.test(f))
    .filter((f) => /executionProviders/.test(fs.readFileSync(path.join(src, f), 'utf8')));
  assert.deepStrictEqual(asking, [], 'prune-onnxruntime.mjs removes the GPU libraries these would load');

  // macOS: the library is there twice; the one the binding names stays.
  const mac = make(TARGETS);
  put(mac, 'darwin/arm64', { 'onnxruntime_binding.node': 'loads @rpath/libonnxruntime.1.dylib', 'libonnxruntime.1.dylib': 'ort', 'libonnxruntime.1.31.1.dylib': 'ort' });
  assert.strictEqual(run(mac, 'darwin', 'arm64').status, 0);
  assert.deepStrictEqual(inside(mac, 'darwin/arm64'), ['libonnxruntime.1.dylib', 'onnxruntime_binding.node']);
  // Not a copy, or nothing says which one is loaded: both stay.
  for (const [binding, second] of [['loads @rpath/libonnxruntime.1.dylib', 'other'], ['loads something else', 'ort']]) {
    const odd = make(TARGETS);
    put(odd, 'darwin/arm64', { 'onnxruntime_binding.node': binding, 'libonnxruntime.1.dylib': 'ort', 'libonnxruntime.1.31.1.dylib': second });
    assert.strictEqual(run(odd, 'darwin', 'arm64').status, 0);
    assert.strictEqual(inside(odd, 'darwin/arm64').length, 3);
  }

  // No target named: this machine's, and the package is loaded afterwards.
  const own = make([...new Set([...TARGETS, here])]);
  const res = run(own);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.match(res.stdout, /library loads/);
  assert.deepStrictEqual(left(own), TARGETS.filter((t) => t === here));

  // The folder to keep is not there: fail, and delete nothing.
  const dir = make(TARGETS);
  const bad = run(dir, 'linux', 'riscv64');
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /nothing deleted/);
  assert.deepStrictEqual(left(dir), TARGETS);

  // No folder named: fail rather than guess at an installed package.
  assert.strictEqual(run().status, 1);
  console.log('PASS pruneonnx');
} finally {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
}
