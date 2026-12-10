import assert from 'node:assert/strict';
import test from 'node:test';

import { findLowFloors, readLockedRanges } from '../check-range-floors.ts';

const lockfile = `---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: 12.26.0
        version: 12.26.0

---
lockfileVersion: '9.0'

catalogs:
  react-19:
    '@tanstack/react-query':
      specifier: ^5.108.4
      version: 5.108.6
    react:
      specifier: 19.3.1
      version: 19.3.1

importers:

  .:
    devDependencies:
      prettier:
        specifier: 3.10.2
        version: 3.10.2

  packages/engine:
    dependencies:
      '@repo/shared':
        specifier: workspace:*
        version: link:../shared
      expr-eval:
        specifier: ^2
        version: 2.0.2
      zod:
        specifier: 'catalog:'
        version: 3.25.76
    devDependencies:
      vitest:
        specifier: ~5.1.2
        version: 5.1.2(@types/node@26.6.11)

packages:

  expr-eval@2.0.2:
    resolution: {integrity: sha512-abc}
`;

// Exact pins, floors at the locked version, catalog: and workspace: protocols
// and the package-manager document stay quiet.
test('reports only catalog and importer floors below the locked version', () => {
  const lowFloors = findLowFloors(readLockedRanges(lockfile));

  assert.deepEqual(
    lowFloors.map(
      (range) => `${range.location} ${range.name} ${range.specifier}`,
    ),
    [
      'catalog react-19 @tanstack/react-query ^5.108.4',
      'packages/engine dependencies expr-eval ^2',
    ],
  );
});
