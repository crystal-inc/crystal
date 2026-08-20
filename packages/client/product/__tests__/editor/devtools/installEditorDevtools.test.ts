import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { getDevTraceStore } from '@repo/shared';
import {
  EDITOR_DEVTOOLS_INSTALL_SENTINEL,
  installEditorDevtools,
} from '@/features/editor/devtools/installEditorDevtools';

const productAppSource = readFileSync(
  new URL('../../../src/ProductApp.tsx', import.meta.url),
  'utf8',
);

afterEach(() => {
  getDevTraceStore()?.dispose();
});

describe('installEditorDevtools', () => {
  it('installs the development trace with the editor-devtools sentinel id', () => {
    installEditorDevtools();

    expect(EDITOR_DEVTOOLS_INSTALL_SENTINEL).toBe(
      'CRYSTAL_EDITOR_DEVTOOLS_TRACE_INSTALL',
    );
    expect(getDevTraceStore()?.installationId).toBe(
      'CRYSTAL_EDITOR_DEVTOOLS_TRACE_INSTALL',
    );
  });

  it('is called once behind ProductApp’s direct DEV gate without a direct trace install', () => {
    expect(productAppSource).not.toContain('installDevTrace');
    expect(
      productAppSource.match(/\binstallEditorDevtools\s*\(\s*\)/g),
    ).toHaveLength(1);
    expect(productAppSource).toMatch(
      /if\s*\(\s*import\.meta\.env\.DEV\s*\)\s*installEditorDevtools\s*\(\s*\)\s*;/,
    );
  });
});
