import type { Harness } from '../../../../harness/index.ts';
import { waitForAbsentByAccessibleName } from '../../../../harness/core/accessibility/element.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../../harness/editor/visual/canvasPixels.ts';
import {
  OVERRIDE_COLLECTIONS,
  addVariantThroughInspector,
  createInstanceAs,
  duplicateSelectedAs,
  expectEffects,
  expectFills,
  expectStrokes,
  resetSelectedInstanceTargets,
  runInstancePropertyOverrideCase,
  selectComponentSet,
  selectInstance,
  selectInstances,
  selectMain,
  setEffects,
  setFillItem,
  setFills,
  setStrokes,
  waitForSelectedInstanceOptions,
  waitForSelectedNodeToBeDetached,
} from './_instancePropertyOverridesTestKit.ts';

function expectSameRenderedColour(
  actual: CanvasPixel,
  expected: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, expected) > 8) {
    throw new Error(
      `${because}: rendered ${formatPixel(actual)}, expected ${formatPixel(expected)}`,
    );
  }
}

async function waitForSourceToBeAbsent(
  harness: Harness,
  name: string,
): Promise<void> {
  await harness.editor.waitForSelectedNames([]);
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    name,
  );
}

describe('editor component instance property overrides — lifecycle', () => {
  it('CMP-OVR-011 — a new instance inherits the current main collection', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);
      await selectMain(harness);
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
      await createInstanceAs(harness, 'Instance D');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
      await selectMain(harness);
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesD);
      await selectInstance(harness, 'Instance A');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);
      await selectInstance(harness, 'Instance D');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesD);
    });
  });

  it('CMP-OVR-012 — duplicating an overridden instance copies an independent override', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setEffects(harness, OVERRIDE_COLLECTIONS.customEffectsA);
      await duplicateSelectedAs(harness, 'Instance D');
      await selectMain(harness);
      await setEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);
      await selectInstance(harness, 'Instance A');
      await expectEffects(harness, OVERRIDE_COLLECTIONS.customEffectsA);
      await selectInstance(harness, 'Instance D');
      await expectEffects(harness, OVERRIDE_COLLECTIONS.customEffectsA);
      await setEffects(harness, OVERRIDE_COLLECTIONS.customEffectsB);
      await selectInstance(harness, 'Instance A');
      await expectEffects(harness, OVERRIDE_COLLECTIONS.customEffectsA);
    });
  });

  it('CMP-OVR-013 — undo and redo restore fill override presence', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectMain(harness);
      await setFillItem(harness, 1, { color: '#00ff00' });
      await selectInstance(harness, 'Instance A');
      await setFillItem(harness, 1, { color: '#0000ff' });
      await harness.input.keyboard.press('Meta+z');
      await expectFills(harness, OVERRIDE_COLLECTIONS.greenFills);
      await harness.input.keyboard.press('Meta+Shift+z');
      await selectMain(harness);
      await setFillItem(harness, 1, { color: '#ffff00' });
      await selectInstance(harness, 'Instance A');
      await expectFills(harness, OVERRIDE_COLLECTIONS.blueFills);
    });
  });

  it('CMP-OVR-014 — resetting an instance restores all appearance inheritance', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setFillItem(harness, 1, { color: '#0000ff' });
      await setStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);

      await selectInstances(harness, ['Instance A']);
      await resetSelectedInstanceTargets(harness);
      await harness.editor.waitForSelectedNames(['Main Component']);
      // Resetting the complete instance includes its explicit name. Rename the
      // still-selected instance through the UI so the remainder of this
      // appearance-focused flow can address it unambiguously.
      await harness.editor.renameSelectedLayer('Instance A');

      await selectMain(harness);
      await setFillItem(harness, 1, { color: '#00ff00' });
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);

      await selectInstance(harness, 'Instance A');
      await expectFills(harness, OVERRIDE_COLLECTIONS.greenFills);
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
    });
  });

  it('CMP-OVR-015 — resetting one change preserves the instance other overrides', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setFillItem(harness, 1, { color: '#0000ff' });
      await setStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);

      await selectInstances(harness, ['Instance A']);
      await resetSelectedInstanceTargets(harness, { specific: 'Fill' });

      await selectMain(harness);
      await setFillItem(harness, 1, { color: '#00ff00' });
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);

      await selectInstance(harness, 'Instance A');
      await expectFills(harness, OVERRIDE_COLLECTIONS.greenFills);
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);
    });
  });

  it('CMP-OVR-016 — resetting one change applies across two selected instances', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setFillItem(harness, 1, { color: '#0000ff' });
      await setStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);
      await selectInstance(harness, 'Instance B');
      await setFillItem(harness, 1, { color: '#ffff00' });
      await setEffects(harness, OVERRIDE_COLLECTIONS.customEffectsB);

      await selectInstances(harness, ['Instance A', 'Instance B']);
      await resetSelectedInstanceTargets(harness, { specific: 'Fill' });

      await selectMain(harness);
      await setFills(harness, OVERRIDE_COLLECTIONS.mainFillsChangedBoth);
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
      await setEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);

      await selectInstance(harness, 'Instance A');
      await expectFills(harness, OVERRIDE_COLLECTIONS.mainFillsChangedBoth);
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);
      await selectInstance(harness, 'Instance B');
      await expectFills(harness, OVERRIDE_COLLECTIONS.mainFillsChangedBoth);
      await expectEffects(harness, OVERRIDE_COLLECTIONS.customEffectsB);
    });
  });

  it('CMP-OVR-017 — deleting a used variant detaches its instances and one undo restores the relation', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      const before = await harness.editor.canvas.nodePixel('Instance A');

      await selectComponentSet(harness);
      await addVariantThroughInspector(harness);
      await harness.editor.selectLayerPath(['Main Component', 'Variant 1']);
      await harness.editor.waitForSelectedNames(['Variant 1']);
      await selectMain(harness);
      await harness.input.keyboard.press('Backspace');
      await waitForSourceToBeAbsent(harness, 'Default');

      await selectInstance(harness, 'Instance A');
      await waitForSelectedNodeToBeDetached(harness);
      expectSameRenderedColour(
        await harness.editor.canvas.nodePixel('Instance A'),
        before,
        'deleting the active variant keeps the detached instance appearance',
      );

      await harness.input.keyboard.press('Meta+z');
      await selectMain(harness);
      await selectInstance(harness, 'Instance A');
      await waitForSelectedInstanceOptions(harness);
      expectSameRenderedColour(
        await harness.editor.canvas.nodePixel('Instance A'),
        before,
        'one undo restores the variant and its instance appearance',
      );
    });
  });

  it('CMP-OVR-018 — deleting a used component detaches its instances and one undo restores the relation', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      const before = await harness.editor.canvas.nodePixel('Instance A');

      await selectComponentSet(harness);
      await harness.input.keyboard.press('Backspace');
      await waitForSourceToBeAbsent(harness, 'Main Component');

      await selectInstance(harness, 'Instance A');
      await waitForSelectedNodeToBeDetached(harness);
      expectSameRenderedColour(
        await harness.editor.canvas.nodePixel('Instance A'),
        before,
        'deleting the component keeps the detached instance appearance',
      );

      await harness.input.keyboard.press('Meta+z');
      await selectComponentSet(harness);
      await selectInstance(harness, 'Instance A');
      await waitForSelectedInstanceOptions(harness);
      expectSameRenderedColour(
        await harness.editor.canvas.nodePixel('Instance A'),
        before,
        'one undo restores the component and its instance appearance',
      );
    });
  });
});
