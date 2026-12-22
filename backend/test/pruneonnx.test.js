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
