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
} from '../../config/suites.ts';
import { E2E_SPECS_DIR, discoverSpecs } from '../../config/specCatalog.ts';
import { buildPrimarySuitePatterns } from '../../config/suitePatterns.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';
import { MACOS_TARGET, WEB_TARGET } from '../../harness/core/runtime/target.ts';
import { DESIGN_AGENT_FIXTURE_SCENARIOS } from '../../harness/design-agent/fixtureControl.ts';
import {
  ALL_PRODUCT_SPECS,
  AUTH_SPECS,
  AUTOCOMPLETE_SPECS,
  DESIGN_AGENT_SPECS,
  FILE_SPECS,
  FRAME_SPEC,
  NATIVE_GATES,
  SPLIT_PAGES_SPEC,
  LIVE_AI_SPEC,
  TRANSFORM_SPECS,
} from './_expectedProductSpecs.ts';

function flattenEntries(entries: readonly (string | string[])[]): string[] {
  return entries.flatMap((entry) => (Array.isArray(entry) ? entry : [entry]));
}

test('the public taxonomy includes the editor domains and isolated renderer parity', () => {
  assert.deepEqual(PRIMARY_SUITE_NAMES, [
    'editor',
    'design-agent',
    'renderer',
    'auth',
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
    'design-agent',
    'renderer',
    'auth',
  ]);
  assert.deepEqual(FULL_SUITE_MEMBERS, [
    'editor',
    'design-agent',
    'renderer',
    'auth',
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
  assert.deepEqual(PRIMARY_SUITES['design-agent'], {
    dir: 'specs/design-agent',
    platforms: ['web'],
    requires: ['webPageExecution'],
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
    const expected = spec.startsWith('specs/design-agent/')
      ? 'design-agent'
      : spec.startsWith('specs/renderer/')
        ? 'renderer'
        : spec.startsWith('specs/auth/')
          ? 'auth'
          : 'editor';
    assert.deepEqual(primarySuitesForSpec(spec), [expected], spec);
  }
});

test('design-agent is a closed web-only suite with exactly the frozen U7 specs', () => {
  assert.deepEqual(
    resolveSpecSelection(
      { kind: 'suites', names: ['design-agent'] },
      WEB_TARGET,
    ),
    DESIGN_AGENT_SPECS,
  );
  assert.throws(
    () =>
      resolveSpecSelection(
        { kind: 'suites', names: ['design-agent'] },
        MACOS_TARGET,
      ),
    /design-agent.*no available specs.*macos-metal/i,
  );
});

test('every frozen design-agent scenario is registered without skip or environment bypass', () => {
  const source = DESIGN_AGENT_SPECS.map((spec) =>
    readFileSync(resolve(E2E_SPECS_DIR, '..', spec), 'utf8'),
  ).join('\n');

  for (const scenario of DESIGN_AGENT_FIXTURE_SCENARIOS) {
    assert.match(source, new RegExp(`['"]${scenario}['"]`), scenario);
  }
  assert.doesNotMatch(
    source,
    /\b(?:describe|it)\.(?:only|skip)\b|\b(?:xdescribe|xit)\b|\bthis\.skip\b|process\.env/,
  );
});

test('creation profile metadata and explicit native gates are registered', () => {
  assert.deepEqual(EXPLICIT_ONLY_SPECS, [
    ...NATIVE_GATES,
    SPLIT_PAGES_SPEC,
    LIVE_AI_SPEC,
  ]);
  assert.deepEqual(Object.keys(SPEC_ELIGIBILITY), [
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
    SPLIT_PAGES_SPEC,
    LIVE_AI_SPEC,
    'specs/editor/creation/text/text-properties.session-parallel.e2e.ts',
    'specs/auth/sign-up-journey.e2e.ts',
    ...TRANSFORM_SPECS,
    'specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
    ...FILE_SPECS,
    ...AUTOCOMPLETE_SPECS,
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

test('design-agent specs bring their own session; every other spec uses the E2E account', () => {
  for (const spec of discoverSpecs()) {
    const ownSession =
      spec.startsWith('specs/design-agent/') ||
      spec.startsWith('specs/editor/design-agent/');
    assert.equal(
      pageSessionForSpec(spec),
      ownSession ? 'own' : 'e2e-account',
      spec,
    );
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
