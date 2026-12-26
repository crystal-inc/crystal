// The same tools and checkouts that build web can supply the native WebView.
// The manifest checks consistency. The caller must trust the producer of JS.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../packages/render-core');
const dist = join(root, 'dist');
const files = ['render_core.js', 'render_core.wasm'];
const manifest = 'crystal-wasm.json';

function sourceId() {
  // Read the canonical list once. Forking sha256sum per file in Git Bash
  // would launch hundreds of extra Windows processes on every dev start.
  const inputs = execFileSync(
    'bash',
    ['scripts/wasm-input-fingerprint.sh', '--list-inputs'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean);
  if (!inputs.length) throw new Error('Empty WASM build input list.');
  const hash = createHash('sha256');
  for (const path of inputs) {
    const bytes = readFileSync(join(root, path));
    hash
      .update(path)
      .update('\0')
      .update(createHash('sha256').update(bytes).digest());
  }
  return hash.digest('hex');
}

function publish(directory, name, bytes) {
  const tmp = join(directory, `.${name}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, bytes, { flag: 'wx' });
    renameSync(tmp, join(directory, name));
  } finally {
    rmSync(tmp, { force: true });
  }
}

function transfer(source, destination, expected) {
  const sourceHash = sourceId();
  if (expected && expected.source !== sourceHash) {
    throw new Error(
      'WASM does not match these render-core sources. Rebuild the handoff or use WSL.',
    );
  }
  const hashes = {};
  const artifacts = files.map((name) => {
    const bytes = readFileSync(join(source, name));
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (!bytes.length || (expected && expected.files?.[name] !== hash)) {
      throw new Error(`Incomplete or mismatched WASM artifact: ${name}`);
    }
    hashes[name] = hash;
    return [name, bytes];
  });
  if (lstatSync(destination, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('Refusing to overwrite a linked WASM directory.');
  }
  mkdirSync(destination, { recursive: true });
  // An import cannot inherit a previously built local toolchain stamp.
  if (expected)
    rmSync(join(destination, '.wasm-build-fingerprint'), { force: true });
  for (const [name, bytes] of artifacts) publish(destination, name, bytes);
  if (!expected)
    publish(
      destination,
      manifest,
      JSON.stringify({ source: sourceHash, files: hashes }, null, 2),
    );
}

function main() {
  const [mode, directory, ...extra] = process.argv.slice(2);
  if (
    (mode === '--export' || mode === '--export-built') &&
    directory &&
    !extra.length &&
    process.platform !== 'win32'
  ) {
    if (mode === '--export') {
      execFileSync('bash', ['scripts/ensure-wasm.sh'], {
        cwd: root,
        stdio: 'inherit',
      });
    } else {
      const current = execFileSync(
        'bash',
        ['scripts/wasm-input-fingerprint.sh'],
        {
          cwd: root,
          encoding: 'utf8',
        },
      ).trim();
      const stamp = readFileSync(
        join(dist, '.wasm-build-fingerprint'),
        'utf8',
      ).trim();
      if (!current || current !== stamp) {
        throw new Error('WASM build stamp is stale. Rebuild before exporting.');
      }
    }
    transfer(dist, resolve(directory));
    return;
  }
  if (mode || process.platform !== 'win32') {
    throw new Error(
      'Usage on Linux or macOS: node scripts/windows-wasm.mjs --export|--export-built <directory>',
    );
  }
  const source = process.env.CRYSTAL_WASM_DIR;
  if (source) {
    const expected = JSON.parse(readFileSync(join(source, manifest), 'utf8'));
    if (!expected?.source || !expected.files)
      throw new Error('Invalid crystal-wasm.json');
    transfer(source, dist, expected);
    return;
  }
  // WSL mounts this checkout. Only the Linux compiler cache lives in the
  // distro, keeping Linux host tools out of the Windows Cargo target tree.
  execFileSync(
    'wsl.exe',
    [
      '--cd',
      root,
      '--exec',
      'bash',
      '-lc',
      'set -e; if [ -f "$HOME/.cargo/env" ]; then . "$HOME/.cargo/env"; fi; export CARGO_TARGET_DIR="$HOME/.cache/crystal/render-core-wasm"; exec bash scripts/ensure-wasm.sh',
    ],
    { stdio: 'inherit' },
  );
}

try {
  main();
} catch (error) {
  console.error('[render-core WASM]', error.message);
  process.exitCode = 1;
}
