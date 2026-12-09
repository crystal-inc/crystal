import assert from 'node:assert/strict';
import test from 'node:test';
import { _setGlobal } from '@wdio/globals';

import type { Harness } from '../../harness/index.ts';
import { WEB_CHROMIUM_PROFILE } from '../../harness/core/runtime/automationProfile.ts';
import { WEB_TARGET } from '../../harness/core/runtime/target.ts';
import {
  expectFills,
  setEffectItem,
  setFillItem,
} from '../../specs/editor/components/instance-property-overrides/_instancePropertyOverridesTestKit.ts';
import { webNameSelector } from '../harness/core/accessibility/_fakeAccessibility.ts';

function asHarness(value: unknown): Harness {
  return value as Harness;
}

test('an absent inherited row is reported as an observable collection mismatch', async () => {
  let controlRequested = false;
  const harness = asHarness({
    editor: {
      async selectedNames() {
        return ['Instance A'];
      },
      appearance() {
        return {
          async count() {
            return 0;
          },
          item() {
            controlRequested = true;
            throw new Error(
              'a missing row must not fall through to control lookup',
            );
          },
        };
      },
    },
  });

  await assert.rejects(
    setFillItem(harness, 1, { color: '#0000ff' }),
    /Selected fixture \["Instance A"\] fill collection: expected item 1, received 0 rows/,
  );
  assert.equal(controlRequested, false);
});

test('opacity edits use the visible percent syntax accepted by the inspector', async () => {
  const calls: string[] = [];
  const harness = asHarness({
    editor: {
      async selectedNames() {
        return ['Instance A'];
      },
      appearance() {
        return {
          async count() {
            return 1;
          },
          item() {
            return {
              async control(field: string) {
                assert.equal(field, 'opacity');
                return {
                  async setValue(value: string) {
                    calls.push(`setValue:${value}`);
                  },
                  async setNumber(value: number) {
                    calls.push(`setNumber:${value}`);
                  },
                  async waitForValue(value: string) {
                    calls.push(`wait:${value}`);
                  },
                };
              },
            };
          },
        };
      },
    },
  });

  await setFillItem(harness, 1, { opacity: 75 });

  assert.deepEqual(calls, ['setValue:75%', 'wait:75']);
});

test('a stable wrong expected row count is reported without a harness timeout', async () => {
  const harness = asHarness({
    editor: {
      async selectedNames() {
        return ['Instance C'];
      },
      appearance() {
        return {
          async count() {
            return 0;
          },
          async waitForCount() {
            throw new Error('a stable product mismatch must not enter a wait');
          },
        };
      },
    },
  });

  await assert.rejects(
    expectFills(harness, [{ color: '#00ff00', opacity: 100 }]),
    /Selected fixture \["Instance C"\] fill collection: expected 1 rows, received 0/,
  );
});

test('a partially materialized collection waits for the remaining inherited rows', async () => {
  let complete = false;
  let waitCalls = 0;
  const harness = asHarness({
    editor: {
      async selectedNames() {
        return ['Instance A'];
      },
      appearance() {
        return {
          async count() {
            return complete ? 2 : 1;
          },
          async waitForCount(expected: number) {
            assert.equal(expected, 2);
            waitCalls += 1;
            complete = true;
          },
          item() {
            assert.equal(complete, true);
            throw new Error(
              'rows are read only after the partial render settles',
            );
          },
        };
      },
    },
  });

  await assert.rejects(
    expectFills(harness, [
      { color: '#ff0000', opacity: 100 },
      { color: '#ffffff', opacity: 20 },
    ]),
    /rows are read only after the partial render settles/,
  );

  assert.equal(waitCalls, 1);
});

test('effect numeric edits reopen details after a color edit remounts the row', async () => {
  let expanded = false;
  let detailsClicks = 0;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        assert.equal(selector, webNameSelector('Hex color'));
        return [];
      },
    },
    false,
  );
  const harness = asHarness({
    target: WEB_TARGET,
    automationProfile: WEB_CHROMIUM_PROFILE,
    editor: {
      async selectedNames() {
        return ['Instance A'];
      },
      appearance() {
        return {
          async count() {
            return 1;
          },
          item() {
            return {
              async hasControl(field: string) {
                assert.equal(field, 'radius');
                return expanded;
              },
              async waitForControl(field: string) {
                assert.equal(field, 'radius');
                assert.equal(expanded, true);
                return {};
              },
              async control(field: string) {
                if (field === 'details') {
                  return {
                    async click() {
                      detailsClicks += 1;
                      expanded = true;
                    },
                  };
                }
                if (field === 'color') {
                  assert.equal(expanded, true);
                  return {
                    async click() {},
                    async waitForValue(value: string) {
                      assert.equal(value, '#ff00ff');
                    },
                  };
                }
                assert.equal(field, 'offset x');
                if (!expanded) throw new Error('effect details are collapsed');
                return {
                  async setNumber(value: number) {
                    assert.equal(value, 2);
                    expanded = false;
                  },
                  async waitForValue(value: string) {
                    assert.equal(value, '2');
                    if (!expanded)
                      throw new Error('effect details are collapsed');
                  },
                };
              },
            };
          },
        };
      },
      async property(name: string) {
        assert.equal(name, 'Hex color');
        return {
          async setValue(value: string) {
            assert.equal(value, '#ff00ff');
            expanded = false;
          },
        };
      },
    },
    input: {
      keyboard: {
        async press() {},
      },
    },
  });

  await setEffectItem(harness, 1, { color: '#ff00ff', offsetX: 2 });

  assert.equal(detailsClicks, 3);
});
