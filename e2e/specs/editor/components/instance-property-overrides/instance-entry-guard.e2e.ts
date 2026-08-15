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

describe('editor component instances — entry guard', () => {
  it('CMP-ENTER-001 — a logical child filling its instance needs a completed double click to enter', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      const instance = await harness.editor.node('Instance A');

      // `Content` covers its instance exactly, so a single click on it has no
      // exposed instance surface left to mean — it selects the instance.
      await instance.click({ at: CONTENT_POINT });
      await harness.editor.waitForSelectedNames(['Instance A']);

      // Two complete press/release pairs inside the double-click window: the
      // release of the second is what hands the layer over.
      await instance.doubleClick({ at: CONTENT_POINT });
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
      // under test and nothing can pair with it.
      await selectInstance(harness, 'Instance A');

      // The instance is open, which is exactly when an ordinary drill hands the
      // click to the layer inside it.
      await (await harness.editor.node('Instance A')).click({
        at: CONTENT_POINT,
      });

      // Read through the LAYERS panel, not the canvas mirror. The mirror names
      // a selected logical layer after the instance that renders it, so it
      // cannot tell "still the instance" from "now the layer inside it" — an
      // assertion made there passes whether or not the guard exists.
      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        'Instance A',
      );
    });
  });
});
