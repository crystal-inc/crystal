import { waitForSelectedLayerName } from '../../../../harness/editor/layers.ts';
import {
  runInstancePropertyOverrideCase,
  selectInstance,
} from './_instancePropertyOverridesTestKit.ts';

/**
 * Low and right of the caption, so the press lands on `Content` alone — the
 * layer that fills its instance exactly and is therefore the one behind the
 * guard. The caption sits in the upper band of the card.
 */
const CONTENT_POINT = { x: 0.85, y: 0.85 } as const;

/**
 * ONE canvas gesture per case, deliberately.
 *
 * Presses pair inside the double-click window, and the window is wide compared
 * with how fast a local driver round-trips: an earlier version of this file put
 * a click before a double click and the first press paired with the second
 * gesture, shifting the pair by one and failing on a product that was correct.
 * Splitting the cases removes the coupling entirely — nothing precedes the
 * gesture under test.
 */
describe('editor component instances — entry guard', () => {
  it('CMP-ENTER-001 — a completed double click enters a logical child that fills its instance', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await (await harness.editor.node('Instance A')).doubleClick({
        at: CONTENT_POINT,
      });

      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        'Content',
      );
    });
  });

  it('CMP-ENTER-002 — an open instance still does not give up its covering layer to one click', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      // Reached through the Layers panel, so no canvas press precedes the one
      // under test.
      await selectInstance(harness, 'Instance A');

      // The instance is open, which is exactly when an ordinary drill hands the
      // click to the layer inside it. THIS is the case that tells the guard
      // apart from the old behaviour — a double click reaches `Content` either
      // way, so CMP-ENTER-001 alone cannot.
      await (await harness.editor.node('Instance A')).click({
        at: CONTENT_POINT,
      });

      // Read through the LAYERS panel, not the canvas mirror. The mirror names
      // a selected logical layer after the instance that renders it, so it
      // cannot tell "still the instance" from "now the layer inside it" and
      // passes whether or not the guard exists.
      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        'Instance A',
      );
    });
  });
});
