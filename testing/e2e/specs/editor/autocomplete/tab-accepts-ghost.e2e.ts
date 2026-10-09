import { expect } from '@wdio/globals';

import { createHarness } from '../../../harness/index.ts';

/**
 * The staged provider reply: one root-level rectangle with its own name.
 *
 * The click below creates a 100 × 100 rectangle centred on canvas point
 * (640, 360), i.e. world y ∈ [310, 410] under the `empty` scenario's
 * `{ x: 0, y: 0, scale: 1 }` camera whatever the docked panels shift x by.
 * The ghost sits above it (y ∈ [100, 200]) so validation never rejects it as a
 * collision, and at x = 640 so its "Tab · Esc" caption lands inside the
 * visible canvas however wide a docked panel is.
 */
const STAGED_COMPLETION =
  '  <Rect id="ghost-card" name="Ghost card" x={640} y={100} w={100} h={100} />\n';

const harness = createHarness();

describe('editor canvas autocomplete', () => {
  it('AUTO-001 — a staged completion appears as a ghost and Tab commits it as a sibling', async () => {
    await harness.app.prepareScenario('empty');
    await harness.autocomplete.stage(STAGED_COMPLETION);
    await harness.editor.selectTool('rectangle');
    await harness.editor.clickCanvas({ x: 640, y: 360 });
    await harness.editor.waitForSelectedNames(['Rectangle 1']);
    // The request waits for the gesture to settle and debounces; Tab before the
    // ghost exists would belong to the browser's focus order instead.
    await harness.autocomplete.waitForSuggestion();
    await harness.input.keyboard.press('Tab');
    await harness.editor.waitForSelectedNames(['Ghost card']);
    // The layers panel lists the topmost sibling first, and an insert lands
    // after the rectangle — so the accepted card is listed above it.
    expect(
      await harness.editor.layerTreeOrder([['Rectangle 1'], ['Ghost card']]),
    ).toEqual(['Ghost card', 'Rectangle 1']);
  });
});
