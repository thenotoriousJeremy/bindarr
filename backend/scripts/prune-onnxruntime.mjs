// onnxruntime-node ships one folder of native libraries per operating system and
// processor (about 290 MB together), and an install only ever loads its own.
// Delete the rest while packaging (Dockerfile, server-release.yml), and what
// Bindarr never loads from the folder that stays.
//
//   node prune-onnxruntime.mjs <path to node_modules/onnxruntime-node> [platform] [arch]
//
// platform and arch are Node's names (process.platform, process.arch) and default
// to this machine's. The folder is named on purpose: run against a development
// checkout this deletes files only a reinstall brings back.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

function fail(message) {
  console.error(`prune-onnxruntime: ${message}`);
  process.exit(1);
}

const [dir, platform = process.platform, arch = process.arch] = process.argv.slice(2);
if (!dir) fail('usage: node prune-onnxruntime.mjs <onnxruntime-node folder> [platform] [arch]');

const pkg = path.resolve(dir);
const bin = path.join(pkg, 'bin');
const subdirs = (p) => fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const napi = fs.existsSync(bin) ? subdirs(bin).filter((n) => n.startsWith('napi-v')) : [];
if (!napi.length) fail(`no bin/napi-v* folder in ${pkg}`);

// Checked for every napi version before anything is deleted: a wrong name, or a
// layout this script does not know, must leave the package as it was.
for (const n of napi) {
  const keep = path.join(bin, n, platform, arch, 'onnxruntime_binding.node');
  if (!fs.existsSync(keep)) fail(`nothing deleted: ${keep} is missing`);
}

for (const n of napi) {
  for (const os of subdirs(path.join(bin, n))) {
    for (const cpu of subdirs(path.join(bin, n, os))) {
      if (os === platform && cpu === arch) continue;
      fs.rmSync(path.join(bin, n, os, cpu), { recursive: true, force: true });
      console.log(`prune-onnxruntime: removed ${n}/${os}/${cpu}`);
    }
    if (os !== platform) fs.rmSync(path.join(bin, n, os), { recursive: true, force: true });
  }
}

// Windows: libraries for the GPU. onnxruntime opens them only for a session that
// asks for one, and Bindarr's sessions never do (test/pruneonnx.test.js checks).
const GPU_ONLY = ['DirectML.dll', 'dxcompiler.dll'];

for (const n of napi) {
  const kept = path.join(bin, n, platform, arch);
  const remove = (name, why) => {
    fs.rmSync(path.join(kept, name));
    console.log(`prune-onnxruntime: removed ${n}/${platform}/${arch}/${name} (${why})`);
  };
  for (const name of GPU_ONLY) if (fs.existsSync(path.join(kept, name))) remove(name, 'only for the GPU');

  // macOS: the library is there twice, under a short and a full version number,
  // because an npm package cannot hold a link. The copy the binding does not name
  // goes. Two files that differ both stay, whatever they are called.
  const binding = fs.readFileSync(path.join(kept, 'onnxruntime_binding.node'));
  const libraries = fs.readdirSync(kept).filter((name) => name.startsWith('libonnxruntime'));
  const named = libraries.filter((name) => binding.includes(name)).map((name) => fs.readFileSync(path.join(kept, name)));
  for (const name of libraries.filter((l) => !binding.includes(l))) {
    const bytes = fs.readFileSync(path.join(kept, name));
    if (named.some((other) => other.equals(bytes))) remove(name, 'a second copy');
  }
}

// Loading the package links the native library, so a wrong prune fails the build
// here. Only possible when what was kept is what is running.
if (platform === process.platform && arch === process.arch) {
  createRequire(import.meta.url)(pkg);
  console.log(`prune-onnxruntime: ${platform}/${arch} kept, library loads`);
} else {
  console.log(`prune-onnxruntime: ${platform}/${arch} kept (not loaded: this machine is ${process.platform}/${process.arch})`);
}
