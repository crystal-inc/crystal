import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { E2E_SPECS_DIR, discoverSpecs } from '../../config/specCatalog.ts';
import {
  automationProfilesForSpec,
  isSpecProfileEligible,
  isSpecTargetEligible,
  requirementsForSpec,
} from '../../config/suites.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';
import { MACOS_TARGET, WEB_TARGET } from '../../harness/core/runtime/target.ts';
import {
  ALL_PRODUCT_SPECS,
  SPLIT_PAGES_SPEC,
  HELD_FRAME_CAPTURE_SPEC,
  OPTION_DRAG_DUPLICATION_SPEC,
} from './_expectedProductSpecs.ts';

test('target eligibility is independent of the automation profile', () => {
  assert.equal(
    isSpecTargetEligible(
      MACOS_TARGET,
      'specs/editor/creation/create-frame.e2e.ts',
    ),
    true,
  );
});

test('native pointer gates declare their automation profile explicitly', () => {
  const spec = 'specs/editor/creation/native-pointer.gate.e2e.ts';
  assert.deepEqual(
    automationProfilesForSpec(
      'specs/editor/creation/native-pointer.gate.e2e.ts',
    ),
    ['macos-embedded'],
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, spec),
    true,
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, spec),
    false,
  );
});

test('the text creation domain uses Chromium on web and Mac2 on macOS', () => {
  const spec = 'specs/editor/creation/text/text-creation.e2e.ts';
  assert.deepEqual(automationProfilesForSpec(spec), [
    'web-chromium',
    'macos-mac2',
  ]);
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, spec),
    false,
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, spec),
    true,
  );
});

test('shape and container creation stays on the embedded macOS profile', () => {
  const specs = [
    'specs/editor/creation/create-ellipse.e2e.ts',
    'specs/editor/creation/create-frame.e2e.ts',
    'specs/editor/creation/create-polygon.e2e.ts',
    'specs/editor/creation/create-rectangle.e2e.ts',
    'specs/editor/creation/create-section.e2e.ts',
    'specs/editor/creation/create-slice.e2e.ts',
    'specs/editor/creation/create-star.e2e.ts',
  ];

  for (const spec of specs) {
    assert.equal(
      isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, spec),
      true,
      spec,
    );
    assert.equal(
      isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, spec),
      false,
      spec,
    );
  }
});

test('selection transforms use document geometry on Chromium and native Embedded', () => {
  const spec = 'specs/editor/transforms/selection-transforms.e2e.ts';
  assert.deepEqual(automationProfilesForSpec(spec), [
    'web-chromium',
    'macos-embedded',
  ]);
  assert.equal(isSpecTargetEligible(WEB_TARGET, spec), true);
  assert.equal(isSpecTargetEligible(MACOS_TARGET, spec), true);
  assert.equal(
    isSpecProfileEligible(WEB_TARGET, WEB_CHROMIUM_PROFILE, spec),
    true,
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, spec),
    true,
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, spec),
    false,
  );
});

test('held frame capture uses the embedded pointer profile on macOS', () => {
  assert.deepEqual(automationProfilesForSpec(HELD_FRAME_CAPTURE_SPEC), [
    'web-chromium',
    'macos-embedded',
  ]);
  assert.equal(
    isSpecProfileEligible(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      HELD_FRAME_CAPTURE_SPEC,
    ),
    true,
  );
  assert.equal(
    isSpecTargetEligible(MACOS_TARGET, HELD_FRAME_CAPTURE_SPEC),
    true,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      HELD_FRAME_CAPTURE_SPEC,
    ),
    true,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      HELD_FRAME_CAPTURE_SPEC,
    ),
    false,
  );
});

test('option drag duplication runs on the two profiles that observe the document', () => {
  assert.deepEqual(automationProfilesForSpec(OPTION_DRAG_DUPLICATION_SPEC), [
    'web-chromium',
    'macos-embedded',
  ]);
  assert.equal(
    isSpecProfileEligible(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      OPTION_DRAG_DUPLICATION_SPEC,
    ),
    true,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      OPTION_DRAG_DUPLICATION_SPEC,
    ),
    true,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      OPTION_DRAG_DUPLICATION_SPEC,
    ),
    false,
  );
});

test('requirementsForSpec combines primary and spec eligibility metadata', () => {
  assert.deepEqual(
    requirementsForSpec('specs/editor/creation/create-frame.e2e.ts'),
    [],
  );
  assert.deepEqual(
    requirementsForSpec('specs/editor/creation/native-pointer.gate.e2e.ts'),
    [],
  );
});

test('discoverSpecs recursively discovers normalized specs paths under E2E_SPECS_DIR', () => {
  const editorSpecs = discoverSpecs(join(E2E_SPECS_DIR, 'editor'));

  assert.ok(editorSpecs.includes('specs/editor/creation/create-frame.e2e.ts'));
  assert.ok(
    editorSpecs.includes('specs/editor/transforms/selection-transforms.e2e.ts'),
  );
  assert.equal(
    editorSpecs.length,
    ALL_PRODUCT_SPECS.filter((spec) => spec.startsWith('specs/editor/')).length,
  );
  assert.ok(editorSpecs.every((spec) => spec.startsWith('specs/editor/')));
  assert.deepEqual(editorSpecs, [...editorSpecs].sort());
});

test('discoverSpecs rejects roots outside E2E_SPECS_DIR', () => {
  assert.throws(
    () => discoverSpecs(resolve(E2E_SPECS_DIR, '..')),
    /outside the E2E specs directory/,
  );
});

test('discoverSpecs does not hide a missing supplied root', () => {
  const missingRoot = mkdtempSync(
    join(E2E_SPECS_DIR, 'editor', '.spec-catalog-'),
  );
  rmSync(missingRoot, { recursive: true });

  assert.throws(
    () => discoverSpecs(missingRoot),
    (error: unknown) =>
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ENOENT',
  );
});

test('discoverSpecs does not follow directory or file symlinks outside E2E_SPECS_DIR', () => {
  const externalRoot = mkdtempSync(
    join(tmpdir(), 'crystal-spec-catalog-outside-'),
  );
  let fixtureRoot: string | undefined;

  try {
    fixtureRoot = mkdtempSync(join(E2E_SPECS_DIR, 'editor', '.spec-catalog-'));
    const externalSpec = join(externalRoot, 'escape.e2e.ts');
    writeFileSync(externalSpec, '');
    symlinkSync(externalRoot, join(fixtureRoot, 'external-directory'), 'dir');
    symlinkSync(
      externalSpec,
      join(fixtureRoot, 'external-file.e2e.ts'),
      'file',
    );

    assert.deepEqual(discoverSpecs(fixtureRoot), []);
  } finally {
    if (fixtureRoot !== undefined) {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
    rmSync(externalRoot, { force: true, recursive: true });
  }
});

test('discoverSpecs returns files, not directories named *.e2e.ts', () => {
  const fixtureRoot = mkdtempSync(
    join(E2E_SPECS_DIR, 'editor', '.spec-catalog-'),
  );

  try {
    mkdirSync(join(fixtureRoot, 'folder.e2e.ts'));

    assert.deepEqual(discoverSpecs(fixtureRoot), []);
  } finally {
    rmSync(fixtureRoot, { force: true, recursive: true });
  }
});

test('split native compositor experiment belongs explicitly to Embedded', () => {
  assert.deepEqual(automationProfilesForSpec(SPLIT_PAGES_SPEC), [
    'macos-embedded',
  ]);
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      SPLIT_PAGES_SPEC,
    ),
    true,
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, SPLIT_PAGES_SPEC),
    false,
  );
  assert.equal(isSpecTargetEligible(WEB_TARGET, SPLIT_PAGES_SPEC), false);
});
