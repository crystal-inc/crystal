import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { WEB_TARGET } from '../../../harness/core/runtime/target.ts';
import { WEB_CHROMIUM_PROFILE } from '../../../harness/core/runtime/automationProfile.ts';
import { createEditor } from '../../../harness/editor/editor.ts';
import { noopInput } from '../core/input/_fakeInput.ts';
import { testExecution } from '../../support/executionTestUtils.ts';
import { webNameSelector } from '../core/accessibility/_fakeAccessibility.ts';

const unusedInput = noopInput();

test('waitForPosition retries absent visible inputs until they materialize', async () => {
  let materialized = false;
  let observations = 0;
  const xInput = {
    async getValue() {
      return '320';
    },
  };
  const yInput = {
    async getValue() {
      return '280';
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (!materialized) return [];
        if (selector === webNameSelector('X')) return [xInput];
        if (selector === webNameSelector('Y')) return [yInput];
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        observations += 1;
        assert.equal(await condition(), false);
        materialized = true;
        observations += 1;
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  // waitForPosition asserts the observed position and resolves void (Task 18 API).
  assert.equal(
    await createEditor(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      unusedInput,
      testExecution(WEB_TARGET),
    ).waitForPosition({
      x: 320,
      y: 280,
    }),
    undefined,
  );
  assert.equal(observations, 2);
});

test('non-finite visible position is terminal on the first WDIO callback', async () => {
  let callbacks = 0;
  const xInput = {
    async getValue() {
      return 'Infinity';
    },
  };
  const yInput = {
    async getValue() {
      return '280';
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        return selector === webNameSelector('X') ? [xInput] : [yInput];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          callbacks += 1;
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );

  await assert.rejects(
    createEditor(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      unusedInput,
      testExecution(WEB_TARGET),
    ).waitForPosition({ x: 320, y: 280 }),
    /Visible X position value must be finite/,
  );
  assert.equal(callbacks, 1);
});
