import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const PRODUCT_SRC = new URL('../../../../src/', import.meta.url);
const LEGACY_PRODUCTION_PATTERN = new RegExp(
  [
    ['Workspace', 'Picker'].join(''),
    ['workspace', 'picker'].join('-'),
    ['listWorkspace', 'PickerWorkspaces'].join(''),
    ['workspaceCatalogQueryKeys', 'picker'].join('\\.'),
  ].join('|'),
);

function productionSources(directory: string): readonly string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return productionSources(path);
    return /\.[cm]?[jt]sx?$/.test(entry) ? [path] : [];
  });
}

describe('legacy workspace picker boundary', () => {
  it('keeps the removed picker out of the production source graph', () => {
    const matches = productionSources(PRODUCT_SRC.pathname).flatMap((path) =>
      LEGACY_PRODUCTION_PATTERN.test(readFileSync(path, 'utf8'))
        ? [relative(PRODUCT_SRC.pathname, path)]
        : [],
    );

    expect(matches).toEqual([]);
  });
});
