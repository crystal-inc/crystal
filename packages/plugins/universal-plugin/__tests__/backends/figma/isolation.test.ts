import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createFigmaBackend } from '@crystal/universal-plugin/figma';

// The core barrel must NOT transitively import the figma adapter, so a non-figma
// bundle never pulls figma code. Assert src/index.ts references no figma adapter
// path (the adapter now lives at ./backends/figma).
describe('adapter isolation', () => {
  it('core barrel does not import the figma adapter', () => {
    const core = readFileSync(fileURLToPath(new URL('../../../src/index.ts', import.meta.url)), 'utf8');
    expect(core).not.toMatch(/backends\/figma/);
  });

  it('the ./figma subpath resolves + exports the real backend entry', () => {
    expect(typeof createFigmaBackend).toBe('function');
  });
});
