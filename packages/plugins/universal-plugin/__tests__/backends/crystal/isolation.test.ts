import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCrystalBackend } from '@crystal/universal-plugin/crystal';

// The core barrel must NOT transitively import the crystal adapter, so a non-crystal
// bundle never pulls crystal code. Assert src/index.ts references no crystal adapter
// path (the adapter lives at ./backends/crystal).
describe('adapter isolation', () => {
  it('core barrel does not import the crystal adapter', () => {
    const core = readFileSync(fileURLToPath(new URL('../../../src/index.ts', import.meta.url)), 'utf8');
    expect(core).not.toMatch(/backends\/crystal/);
  });

  it('the ./crystal subpath resolves + exports the real backend entry', () => {
    expect(typeof createCrystalBackend).toBe('function');
  });
});
