import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('the committed native bundle matches the sources', () => {
  const out = mkdtempSync(join(tmpdir(), 'web-capture-'));
  execFileSync(
    'pnpm',
    [
      'exec',
      'vite',
      'build',
      '--config',
      'vite.bundle.config.ts',
      '--outDir',
      out,
    ],
    { cwd: join(__dirname, '..'), stdio: 'pipe' },
  );
  const fresh = readFileSync(join(out, 'webCapture.js'), 'utf8');
  const committed = readFileSync(
    join(__dirname, '../../../apps/native/src-tauri/src/browser/webCapture.js'),
    'utf8',
  );
  expect(committed).toBe(fresh);
}, 60_000);
