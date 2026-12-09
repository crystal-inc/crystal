import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createCrystalBackend } from '@crystal/universal-plugin/crystal';
import { createFigmaBackend } from '@crystal/universal-plugin/figma';
import { createPenpotBackend } from '@crystal/universal-plugin/penpot';

it('keeps adapters out of the core entry and available through their public subpaths', () => {
  const core = readFileSync(
    new URL('../../src/index.ts', import.meta.url),
    'utf8',
  );
  expect(core).not.toMatch(/backends\/(?:crystal|figma|penpot)/);
  expect(createCrystalBackend).toBeTypeOf('function');
  expect(createFigmaBackend).toBeTypeOf('function');
  expect(createPenpotBackend).toBeTypeOf('function');
});
