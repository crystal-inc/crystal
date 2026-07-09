import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGlazeBackend } from '@glaze/universal-plugin/glaze';

// The core barrel must NOT transitively import the glaze adapter, so a non-glaze
// bundle never pulls glaze code. Assert src/index.ts references no glaze adapter
// path (the adapter lives at ./backends/glaze).
describe('adapter isolation', () => {
  it('core barrel does not import the glaze adapter', () => {
    const core = readFileSync(fileURLToPath(new URL('../../../src/index.ts', import.meta.url)), 'utf8');
    expect(core).not.toMatch(/backends\/glaze/);
  });

  it('the ./glaze subpath resolves + exports the real backend entry', () => {
    expect(typeof createGlazeBackend).toBe('function');
  });
});
