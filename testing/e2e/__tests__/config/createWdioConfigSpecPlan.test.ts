import assert from 'node:assert/strict';
import test from 'node:test';

import { createWdioConfig } from '../../config/createWdioConfig.ts';
import { createTargetExecutionPlan } from '../../config/executionPlan.ts';
import {
  WDIO_SPEC_PLAN_ENV,
  serializeWdioSpecPlan,
} from '../../config/wdioSpecPlan.ts';
import {
  e2eSpec,
  resolveSpecSelection,
  type WdioSuiteSpecs,
} from '../../config/suites.ts';
import { WEB_CHROMIUM_PROFILE } from '../../harness/core/runtime/automationProfile.ts';
import { WEB_TARGET } from '../../harness/core/runtime/target.ts';
import { testExecution } from '../support/executionTestUtils.ts';

const exactSpecs: WdioSuiteSpecs = [
  [e2eSpec('specs/editor/creation/create-frame.e2e.ts')],
];

function internalEnvironment(
  specs: WdioSuiteSpecs = exactSpecs,
): Readonly<Record<string, string>> {
  return {
    [WDIO_SPEC_PLAN_ENV]: serializeWdioSpecPlan({
      target: WEB_TARGET,
      automationProfile: WEB_CHROMIUM_PROFILE,
      specs,
    }),
  };
}

test('an orchestrated WDIO config uses the exact internal specs without re-resolving a suite', () => {
  const config = createWdioConfig(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    testExecution(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    'owned',
    ['node', 'wdio'],
    internalEnvironment(),
  );

  assert.deepEqual(config.specs, exactSpecs);
  assert.ok(config.suites);
});

test('an internal plan rejects every simultaneous public suite or spec route', () => {
  for (const argv of [
    ['node', 'wdio', '--suite', 'editor'],
    ['node', 'wdio', '--suite=editor'],
    ['node', 'wdio', '--spec', 'specs/editor/creation/create-frame.e2e.ts'],
    ['node', 'wdio', '--spec=specs/editor/creation/create-frame.e2e.ts'],
  ]) {
    assert.throws(
      () =>
        createWdioConfig(
          WEB_TARGET,
          WEB_CHROMIUM_PROFILE,
          testExecution(WEB_TARGET, WEB_CHROMIUM_PROFILE),
          'owned',
          argv,
          internalEnvironment(),
        ),
      /internal WDIO spec plan.*--suite|--spec/i,
    );
  }
});

test('a malformed internal plan never falls back to the default editor suite', () => {
  assert.throws(
    () =>
      createWdioConfig(
        WEB_TARGET,
        WEB_CHROMIUM_PROFILE,
        testExecution(WEB_TARGET, WEB_CHROMIUM_PROFILE),
        'owned',
        ['node', 'wdio'],
        { [WDIO_SPEC_PLAN_ENV]: '{' },
      ),
    /Invalid WDIO spec plan/,
  );
});

test('without an internal plan the low-level config retains its editor default', () => {
  const config = createWdioConfig(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    testExecution(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    'eligible',
    ['node', 'wdio'],
    {},
  );
  const editorSpecs = resolveSpecSelection(
    { kind: 'suites', names: ['editor'] },
    WEB_TARGET,
  );
  const expectedSpecs = createTargetExecutionPlan({
    target: WEB_TARGET,
    concreteSpecs: editorSpecs,
    profileSelection: {
      mode: 'forced',
      profile: WEB_CHROMIUM_PROFILE,
    },
  }).partitions[0]?.specs;

  assert.deepEqual(config.specs, expectedSpecs);
});
