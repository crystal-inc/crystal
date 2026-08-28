import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { nativeDevProfileFromConfig } from './native-dev-profile.ts';

const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(scriptsDirectory, '..');
const nativeCrate = join(workspaceRoot, 'apps', 'native', 'src-tauri');
const profile = nativeDevProfileFromConfig(workspaceRoot);

console.info(`[native-dev] worktree profile ${profile.identifier}`);

const child = spawn(
  'cargo',
  [
    'tauri',
    'dev',
    '--config',
    JSON.stringify(profile.configOverlay),
    ...process.argv.slice(2),
  ],
  {
    cwd: nativeCrate,
    stdio: 'inherit',
  },
);

child.once('error', (error) => {
  console.error(`[native-dev] could not start Tauri: ${error.message}`);
  process.exitCode = 1;
});

child.once('exit', (code, signal) => {
  if (signal !== null) {
    process.kill(process.pid, signal);
    return;
  }
  process.exitCode = code ?? 1;
});
