import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const targets = [
  { name: 'web', root: 'apps/web', mode: 'production' },
  { name: 'native macOS', root: 'apps/native', mode: 'tauri-macos' },
  { name: 'native iOS', root: 'apps/native', mode: 'tauri-ios' },
];
const forbiddenMarkers = [
  'GLAZE_DEV_AI_EXPERIMENTS',
  'v1-autocomplete-local',
  '[ai-devPanel]',
  'autocomplete.demo-suggestion',
];

for (const target of targets) {
  const outDir = await mkdtemp(join(tmpdir(), 'glaze-production-bundle-'));
  try {
    await runViteBuild(resolve(repoRoot, target.root), target.mode, outDir);
    const emittedJavaScript = (
      await Promise.all(
        (await listJavaScript(outDir)).map((path) => readFile(path, 'utf8')),
      )
    ).join('\n');

    for (const marker of forbiddenMarkers) {
      if (emittedJavaScript.includes(marker)) {
        throw new Error(`${target.name} production bundle contains development AI marker: ${marker}`);
      }
    }
    console.log(`[production-dev-ai-boundary] ${target.name}: clean`);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

function runViteBuild(cwd, mode, outDir) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      'pnpm',
      ['exec', 'vite', 'build', '--mode', mode, '--outDir', outDir, '--emptyOutDir'],
      { cwd, stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolvePromise();
        return;
      }
      reject(
        new Error(
          `Vite build failed for ${cwd} (${signal === null ? `exit ${code}` : `signal ${signal}`})\n${stderr}`,
        ),
      );
    });
  });
}

async function listJavaScript(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return listJavaScript(path);
      return Promise.resolve(entry.name.endsWith('.js') ? [path] : []);
    }),
  );
  return nested.flat();
}
