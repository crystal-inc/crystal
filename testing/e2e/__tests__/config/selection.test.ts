import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import { E2E_SPECS_DIR } from '../../config/specCatalog.ts';
import {
  EXPLICIT_ONLY_SPECS,
  UnknownSuiteError,
  resolveSpecSelection,
  resolveSuiteCandidates,
  type SpecSelection,
} from '../../config/suites.ts';
import { MACOS_TARGET, WEB_TARGET } from '../../harness/core/runtime/target.ts';
import {
  COMPONENT_OVERRIDE_SPECS,
  FRAME_SPEC,
  NATIVE_GATES,
  PERF_GATES,
  ORDINARY_CREATION_SPECS,
  ORDINARY_PRODUCT_SPECS,
  RENDERER_SPECS,
  AUTH_SPECS,
  TEAMS_SPECS,
} from './_expectedProductSpecs.ts';

test('components resolves the instance property override contracts', () => {
  assert.deepEqual(
    resolveSuiteCandidates('components'),
    COMPONENT_OVERRIDE_SPECS,
  );
  assert.deepEqual(
    resolveSpecSelection({ kind: 'suites', names: ['components'] }, WEB_TARGET),
    COMPONENT_OVERRIDE_SPECS,
  );
});

test('creation resolves deterministic concrete registry candidates', () => {
  assert.deepEqual(
    resolveSuiteCandidates('creation'),
    [...ORDINARY_CREATION_SPECS, ...NATIVE_GATES].toSorted(),
  );
});

test('smoke resolves exactly the complete Frame creation contract', () => {
  assert.deepEqual(resolveSuiteCandidates('smoke'), [FRAME_SPEC]);
  assert.deepEqual(
    resolveSpecSelection({ kind: 'suites', names: ['smoke'] }, WEB_TARGET),
    [FRAME_SPEC],
  );
});

test('editor resolves its product contracts and full also includes renderer parity and auth', () => {
  assert.deepEqual(
    resolveSpecSelection({ kind: 'suites', names: ['editor'] }, WEB_TARGET),
    ORDINARY_PRODUCT_SPECS,
  );
  assert.deepEqual(
    resolveSpecSelection({ kind: 'suites', names: ['full'] }, WEB_TARGET),
    [
      ...ORDINARY_PRODUCT_SPECS,
      ...RENDERER_SPECS,
      ...AUTH_SPECS,
      'specs/product-access/full-and-local.e2e.ts',
      ...TEAMS_SPECS.filter(
        (spec) =>
          spec !== 'specs/teams/native-links.e2e.ts' &&
          spec !== 'specs/teams/live-collaboration-native.e2e.ts',
      ),
    ].toSorted(),
  );
});

test('multi-suite selection unions overlapping suites exactly once', () => {
  assert.deepEqual(
    resolveSpecSelection(
      {
        kind: 'suites',
        names: ['full', 'editor', 'components', 'creation', 'smoke'],
      },
      WEB_TARGET,
    ),
    [
      ...ORDINARY_PRODUCT_SPECS,
      ...RENDERER_SPECS,
      ...AUTH_SPECS,
      'specs/product-access/full-and-local.e2e.ts',
      ...TEAMS_SPECS.filter(
        (spec) =>
          spec !== 'specs/teams/native-links.e2e.ts' &&
          spec !== 'specs/teams/live-collaboration-native.e2e.ts',
      ),
    ].toSorted(),
  );
});

test('multi-suite selection rejects an empty suite list defensively', () => {
  assert.throws(
    () =>
      resolveSpecSelection(
        { kind: 'suites', names: [] } as unknown as SpecSelection,
        WEB_TARGET,
      ),
    /at least one suite/i,
  );
});

test('named suites exclude explicit-only gates', () => {
  assert.deepEqual(EXPLICIT_ONLY_SPECS, [...NATIVE_GATES, ...PERF_GATES]);
  for (const name of [
    'full',
    'editor',
    'components',
    'creation',
    'smoke',
  ] as const) {
    const selected = resolveSpecSelection(
      { kind: 'suites', names: [name] },
      MACOS_TARGET,
    );
    assert.deepEqual(
      selected.filter((spec) => EXPLICIT_ONLY_SPECS.includes(spec)),
      [],
      name,
    );
  }
});

test('explicit paths retain native pointer gates', () => {
  for (const path of NATIVE_GATES) {
    assert.deepEqual(
      resolveSpecSelection({ kind: 'spec', path }, MACOS_TARGET),
      [path],
    );
  }
});

test('unknown suites list only current canonical names', () => {
  assert.throws(
    () => resolveSuiteCandidates('native'),
    (error: unknown) => {
      assert.ok(error instanceof UnknownSuiteError);
      assert.equal(error.suiteName, 'native');
      assert.deepEqual(error.knownSuiteNames, [
        'full',
        'editor',
        'components',
        'creation',
        'smoke',
        'tokens',
        'renderer',
        'auth',
        'teams',
        'product-access',
      ]);
      return true;
    },
  );
});

test('explicit spec paths outside E2E_SPECS_DIR are rejected', () => {
  const outsidePath = resolve(E2E_SPECS_DIR, '..', 'outside.e2e.ts');

  assert.throws(
    () => resolveSpecSelection({ kind: 'spec', path: outsidePath }, WEB_TARGET),
    /outside the E2E specs directory/,
  );
});
