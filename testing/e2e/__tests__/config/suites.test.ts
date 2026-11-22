import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  COMPOSED_SUITE_NAMES,
  EXPLICIT_ONLY_SPECS,
  FULL_SUITE_MEMBERS,
  PRIMARY_SUITES,
  PRIMARY_SUITE_NAMES,
  SPEC_ELIGIBILITY,
  SUITE_NAMES,
  e2eSpec,
  isSpecProfileEligible,
  isSpecTargetEligible,
  pageSessionForSpec,
  primarySuitesForSpec,
  requirementsForSpec,
  resolveSpecSelection,
  wdioSuitesForTarget,
  specEntriesUseTeams,
  specEntriesUseDocumentTransportFault,
} from '../../config/suites.ts';
import { E2E_SPECS_DIR, discoverSpecs } from '../../config/specCatalog.ts';
import { buildPrimarySuitePatterns } from '../../config/suitePatterns.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';
import { MACOS_TARGET, WEB_TARGET } from '../../harness/core/runtime/target.ts';
import {
  AGENT_SPECS,
  ALL_PRODUCT_SPECS,
  AUTH_SPECS,
  AUTOCOMPLETE_SPECS,
  FILE_SPECS,
  FRAME_SPEC,
  NATIVE_GATES,
  PERF_GATES,
  TRANSFORM_SPECS,
} from './_expectedProductSpecs.ts';

function flattenEntries(entries: readonly (string | string[])[]): string[] {
  return entries.flatMap((entry) => (Array.isArray(entry) ? entry : [entry]));
}

test('the public taxonomy includes the editor domains and isolated renderer parity', () => {
  assert.deepEqual(PRIMARY_SUITE_NAMES, [
    'editor',
    'renderer',
    'auth',
    'teams',
    'product-access',
  ]);
  assert.deepEqual(COMPOSED_SUITE_NAMES, [
    'full',
    'components',
    'creation',
    'smoke',
    'tokens',
  ]);
  assert.deepEqual(SUITE_NAMES, [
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
  assert.deepEqual(FULL_SUITE_MEMBERS, [
    'editor',
    'renderer',
    'auth',
    'teams',
    'product-access',
  ]);
  assert.deepEqual(PRIMARY_SUITES.auth, {
    dir: 'specs/auth',
    platforms: ['web', 'macos'],
    cost: 'cheap',
    expectedRed: false,
    execution: 'resettable',
  });
  assert.deepEqual(PRIMARY_SUITES.editor, {
    dir: 'specs/editor',
    cost: 'cheap',
    expectedRed: false,
    execution: 'resettable',
  });
  assert.deepEqual(PRIMARY_SUITES.renderer, {
    dir: 'specs/renderer',
    platforms: ['web'],
    requires: ['visualComparison', 'webPageExecution'],
    cost: 'expensive',
    expectedRed: false,
    execution: 'isolated',
  });
});

test('discovery equals the intentionally retained product specs', () => {
  assert.deepEqual(discoverSpecs(), ALL_PRODUCT_SPECS);
});

test('every discovered spec belongs to exactly one real primary suite', () => {
  for (const spec of discoverSpecs()) {
    const expected = spec.startsWith('specs/renderer/')
      ? 'renderer'
      : spec.startsWith('specs/teams/')
        ? 'teams'
        : spec.startsWith('specs/auth/')
          ? 'auth'
          : spec.startsWith('specs/product-access/')
            ? 'product-access'
            : 'editor';
    assert.deepEqual(primarySuitesForSpec(spec), [expected], spec);
  }
});

test('creation profile metadata and explicit native gates are registered', () => {
  assert.deepEqual(EXPLICIT_ONLY_SPECS, [...NATIVE_GATES, ...PERF_GATES]);
  assert.deepEqual(Object.keys(SPEC_ELIGIBILITY), [
    'specs/teams/live-collaboration.e2e.ts',
    'specs/teams/live-collaboration-tools.e2e.ts',
    'specs/teams/live-collaboration-text.e2e.ts',
    'specs/teams/live-collaboration-tokens.e2e.ts',
    'specs/teams/live-collaboration-native.e2e.ts',
    'specs/teams/pending-origins.e2e.ts',
    'specs/teams/provider-login.e2e.ts',
    'specs/teams/native-links.e2e.ts',
    'specs/editor/components/instance-property-overrides/instance-descendant-editing.e2e.ts',
    'specs/editor/components/instance-property-overrides/instance-entry-guard.e2e.ts',
    'specs/editor/creation/create-ellipse.e2e.ts',
    'specs/editor/creation/create-frame.e2e.ts',
    'specs/editor/creation/create-polygon.e2e.ts',
    'specs/editor/creation/create-rectangle.e2e.ts',
    'specs/editor/creation/create-section.e2e.ts',
    'specs/editor/creation/create-slice.e2e.ts',
    'specs/editor/creation/create-star.e2e.ts',
    'specs/editor/creation/frame-held-capture.e2e.ts',
    ...NATIVE_GATES,
    ...PERF_GATES,
    'specs/editor/creation/text/text-properties.session-parallel.e2e.ts',
    'specs/auth/sign-up-journey.e2e.ts',
    ...TRANSFORM_SPECS,
    'specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
    ...FILE_SPECS,
    ...AUTOCOMPLETE_SPECS,
    ...AGENT_SPECS,
  ]);

  const web = wdioSuitesForTarget(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  for (const name of ['full', 'editor', 'creation'] as const) {
    const patterns = flattenEntries(web[name] ?? []);
    assert.ok(patterns.some((pattern) => pattern.includes('specs/editor')));
    for (const gate of NATIVE_GATES) {
      assert.ok(patterns.includes(`!${e2eSpec(gate)}`), `${name}: ${gate}`);
    }
  }
  assert.deepEqual(web.components, [
    [e2eSpec('specs/editor/components/**/*.e2e.ts')],
  ]);
  assert.deepEqual(web.smoke, [[e2eSpec(FRAME_SPEC)]]);
});

test('native gates are target-compatible but Embedded-profile-only', () => {
  for (const gate of NATIVE_GATES) {
    assert.equal(isSpecTargetEligible(MACOS_TARGET, gate), true);
    assert.equal(
      isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, gate),
      true,
    );
    assert.equal(
      isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, gate),
      false,
    );
    assert.deepEqual(requirementsForSpec(gate), []);
  }
});

test('suite pattern builder preserves future isolated/excluded grouping support', () => {
  const suiteGlob = e2eSpec('specs/editor/**/*.e2e.ts');
  const excluded = 'specs/editor/example-excluded.e2e.ts';
  const isolated = 'specs/editor/example-isolated.e2e.ts';

  assert.deepEqual(
    buildPrimarySuitePatterns({
      suiteGlob,
      execution: 'resettable',
      excludedSpecs: new Set([excluded]),
      isolatedSpecs: [isolated],
      resolveSpec: e2eSpec,
    }),
    [
      [suiteGlob, `!${e2eSpec(excluded)}`, `!${e2eSpec(isolated)}`],
      e2eSpec(isolated),
    ],
  );
});

test('platform-specific specs never duplicate a shared semantic spec', () => {
  const specs = new Set(discoverSpecs());
  const suffix = /\.(web|macos|ios|android|windows)\.e2e\.ts$/;
  for (const spec of specs) {
    if (!suffix.test(spec)) continue;
    assert.equal(specs.has(spec.replace(suffix, '.e2e.ts')), false);
  }
});

test('retained product specs do not import product internals', () => {
  for (const spec of discoverSpecs()) {
    const source = readFileSync(resolve(E2E_SPECS_DIR, '..', spec), 'utf8');
    assert.doesNotMatch(source, /packages\/client\/product|@repo\/product/);
  }
});

test('every retained spec uses the E2E account', () => {
  for (const spec of discoverSpecs()) {
    assert.equal(pageSessionForSpec(spec), 'e2e-account', spec);
  }
});

test('auth runs on web and on macOS, where the session travels as a bearer token', () => {
  const SESSION_SPEC = 'specs/auth/session-survives-reset.e2e.ts';
  const SIGN_UP_SPEC = 'specs/auth/sign-up-journey.e2e.ts';
  assert.deepEqual(
    resolveSpecSelection({ kind: 'suites', names: ['auth'] }, WEB_TARGET),
    AUTH_SPECS,
  );
  for (const spec of AUTH_SPECS) {
    assert.equal(
      isSpecProfileEligible(WEB_TARGET, WEB_CHROMIUM_PROFILE, spec),
      true,
    );
  }
  // The session spec asks the product, so it means the same thing on every profile; embedded owns
  // it by default and Mac2 can be forced to prove its own sign-in path.
  assert.deepEqual(
    resolveSpecSelection({ kind: 'suites', names: ['auth'] }, MACOS_TARGET),
    [SESSION_SPEC],
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, SESSION_SPEC),
    true,
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, SESSION_SPEC),
    true,
  );
  // Sign-up opens a mailed link in the page and reads a real browser's cookie session.
  assert.equal(isSpecTargetEligible(MACOS_TARGET, SIGN_UP_SPEC), false);
});

test('Teams stack selection follows selected entries and ignores negative exclusions', () => {
  assert.equal(
    specEntriesUseTeams(['specs/auth/session-survives-reset.e2e.ts']),
    false,
  );
  assert.equal(
    specEntriesUseTeams(['!specs/teams/membership-journey.e2e.ts']),
    false,
  );
  assert.equal(
    specEntriesUseTeams([[e2eSpec('specs/teams/membership-journey.e2e.ts')]]),
    true,
  );
});

test('Teams provider browser execution is web-only and native OS links are mac2-only', () => {
  assert.equal(
    isSpecProfileEligible(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'specs/teams/pending-origins.e2e.ts',
    ),
    true,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      'specs/teams/pending-origins.e2e.ts',
    ),
    false,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      'specs/teams/pending-origins.e2e.ts',
    ),
    false,
  );
  assert.equal(
    isSpecProfileEligible(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'specs/teams/provider-login.e2e.ts',
    ),
    true,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      'specs/teams/provider-login.e2e.ts',
    ),
    false,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      'specs/teams/provider-login.e2e.ts',
    ),
    false,
  );
  assert.equal(
    isSpecProfileEligible(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      'specs/teams/native-links.e2e.ts',
    ),
    true,
  );
  assert.equal(
    isSpecProfileEligible(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'specs/teams/native-links.e2e.ts',
    ),
    false,
  );
});

test('document fault capability belongs only to concrete selected pending/native-link specs', () => {
  assert.equal(
    specEntriesUseDocumentTransportFault([
      'specs/teams/membership-journey.e2e.ts',
    ]),
    false,
  );
  assert.equal(
    specEntriesUseDocumentTransportFault([
      '!specs/teams/pending-origins.e2e.ts',
    ]),
    false,
  );
  assert.equal(
    specEntriesUseDocumentTransportFault(['specs/teams/**/*.e2e.ts']),
    false,
  );
  assert.equal(
    specEntriesUseDocumentTransportFault([
      [e2eSpec('specs/teams/pending-origins.e2e.ts')],
    ]),
    true,
  );
  assert.equal(
    specEntriesUseDocumentTransportFault([
      [e2eSpec('specs/teams/native-links.e2e.ts')],
    ]),
    true,
  );
});
