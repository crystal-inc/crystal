import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPenpotBackend } from '@crystal/universal-plugin/penpot';

// The core barrel must NOT transitively import the penpot adapter, so a non-penpot
// bundle never pulls penpot code. Assert src/index.ts references no penpot adapter
// path (the adapter lives at ./backends/penpot).
describe('adapter isolation', () => {
  it('core barrel does not import the penpot adapter', () => {
    const core = readFileSync(fileURLToPath(new URL('../../../src/index.ts', import.meta.url)), 'utf8');
    expect(core).not.toMatch(/backends\/penpot/);
  });

  it('the ./penpot subpath resolves + exports the backend entry', () => {
    expect(createPenpotBackend).toBeDefined();
  });
});
