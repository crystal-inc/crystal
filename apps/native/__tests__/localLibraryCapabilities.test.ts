import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
it('the packaged E2E overlay retains the same local-library capability as production', () => {
  const overlay = JSON.parse(
    readFileSync(
      new URL('../src-tauri/tauri.e2e.conf.json', import.meta.url),
      'utf8',
    ),
  );
  expect(overlay.app.security.capabilities).toContain('local-library');
});
