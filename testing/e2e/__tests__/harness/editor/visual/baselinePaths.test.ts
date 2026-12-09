import assert from 'node:assert/strict';
import test from 'node:test';

import { testExecution } from '../../../support/executionTestUtils.ts';
import { MACOS_EMBEDDED_PROFILE } from '../../../../harness/core/runtime/automationProfile.ts';
import { MACOS_TARGET } from '../../../../harness/core/runtime/target.ts';
import { visualBaselineDirectory } from '../../../../harness/editor/visual/baselinePaths.ts';

test('a profile without a visual adapter cannot create a baseline directory', () => {
  const execution = testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);

  assert.throws(
    () =>
      visualBaselineDirectory(
        '/repo/e2e/specs/editor/example.e2e.ts',
        execution,
      ),
    /macos-embedded.*no visual baseline identity/i,
  );
});
