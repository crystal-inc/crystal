import {
  OVERRIDE_COLLECTIONS,
  createInstanceAs,
  duplicateSelectedAs,
  expectEffects,
  expectFills,
  expectStrokes,
  runInstancePropertyOverrideCase,
  selectInstance,
  selectMain,
  setEffects,
  setFillItem,
  setStrokes,
} from './_instancePropertyOverridesTestKit.ts';

describe('editor component instance property overrides — lifecycle', () => {
  // TODO: no end-to-end case for resetting overrides. The behaviour is covered
  // by DOM tests over the real document; add one here only if the menu grows a
  // path those cannot reach (a native menu, a cross-window gesture).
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
});
