import {
  OVERRIDE_COLLECTIONS,
  createInstanceAs,
  duplicateSelectedAs,
  expectEffects,
  expectFills,
  expectStrokes,
  resetSelectedInstances,
  runInstancePropertyOverrideCase,
  selectInstance,
  selectInstances,
  selectMain,
  setEffects,
  setFillItem,
  setFills,
  setStrokes,
} from './_instancePropertyOverridesTestKit.ts';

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
      await resetSelectedInstances(harness);
      await harness.editor.waitForSelectedNames(['Main Component']);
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
      await resetSelectedInstances(harness, { specific: 'Fill' });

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
      await resetSelectedInstances(harness, { specific: 'Fill' });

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
});
