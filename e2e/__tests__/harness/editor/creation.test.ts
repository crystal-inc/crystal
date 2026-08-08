import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { noopInput } from '../core/input/_fakeInput.ts';
import { MACOS_MAC2_PROFILE } from '../../../harness/core/runtime/automationProfile.ts';
import { MACOS_TARGET } from '../../../harness/core/runtime/target.ts';
import { createCreationActions } from '../../../harness/editor/creation.ts';
import type { CanvasHarness } from '../../../harness/editor/canvas.ts';

/**
 * The accessibility bridge does not activate a menu item by name — the menu
 * opens and nothing fires. Picking a sub-tool therefore has to say so, and that
 * is what this pins: the mechanism is covered elsewhere, this is the call site
 * asking for it. It cost a full macOS run to find the first time.
 */
test('Mac2 picks a sub-tool by aiming, because a menu item cannot be named', async () => {
  const activations: Array<{ elementId: string; options: unknown }> = [];
  const present = new Map<string, string>([
    ['Shapes menu', 'shapes-menu-trigger'],
    ['Shapes options', 'shapes-popup'],
    ['Rectangle', 'rectangle-row'],
  ]);
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        const match = /title == '(.+)'/.exec(selector);
        const elementId = match?.[1] === undefined ? undefined : present.get(match[1]);
        if (elementId === undefined) return [];
        return [
          {
            elementId,
            async getTagName() {
              return 'button';
            },
            async $$() {
              return [{ elementId: 'rectangle-row', async getTagName() { return 'button'; } }];
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        while (!(await condition())) {}
        return true;
      },
    },
    false,
  );

  const input = noopInput();
  input.clickControl = async (element, options) => {
    activations.push({ elementId: element.elementId, options });
  };

  await createCreationActions(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
    {} as CanvasHarness,
  ).selectTool('rectangle');

  const row = activations.at(-1);
  assert.equal(row?.elementId, 'rectangle-row');
  assert.deepEqual(row?.options, { mustBeAimed: 'menu-item' });
});
