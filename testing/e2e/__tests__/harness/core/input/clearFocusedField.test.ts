import assert from 'node:assert/strict';
import test from 'node:test';
import { _setGlobal } from '@wdio/globals';
import { clearFocusedField } from '../../../../harness/core/input/clearFocusedField.ts';
import { observedValue } from '../../../../harness/core/wait.ts';
import {
  clearArtifactErrors,
  readArtifactErrors,
} from '../../../../reporting/failureArtifacts/state.ts';

// A driver can acknowledge physical keys while its field retains the old value.
// The observable result must reject replacement and keep credentials out of diagnostics.
test('failed native field clearing reports only emptiness instead of the input contents', async (t) => {
  clearArtifactErrors();
  t.after(clearArtifactErrors);
  const privateValue = 'private-fixture-content';
  _setGlobal(
    'browser',
    {
      async waitUntil(
        check: () => Promise<boolean>,
        options: { timeoutMsg: string },
      ) {
        assert.equal(await check(), false);
        throw Error(options.timeoutMsg);
      },
    },
    false,
  );
  await assert.rejects(
    clearFocusedField(
      {
        keyboard: {
          press: async () => undefined,
          pressSequence: async () => undefined,
          type: async () => undefined,
        },
      },
      'macos-w3c',
      async () => privateValue,
      async () => observedValue(privateValue),
      'credential field',
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes('last observed: false'));
      assert.ok(!error.message.includes(privateValue));
      assert.ok(
        readArtifactErrors().every((entry) => !entry.includes(privateValue)),
      );
      assert.ok(
        readArtifactErrors().some((entry) =>
          entry.includes('last observed: false'),
        ),
      );
      return true;
    },
  );
});
