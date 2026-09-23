import {
  OVERRIDE_COLLECTIONS,
  changeHistorySentinelWidth,
  expectEffects,
  expectFills,
  expectStrokes,
  runInstancePropertyOverrideCase,
  selectHistorySentinel,
  selectInstance,
  selectMain,
  setEffects,
  setFillItem,
  setFills,
  setStrokes,
} from './_instancePropertyOverridesTestKit.ts';

describe('editor component instance property overrides — presence', () => {
  it('CMP-OVR-004 — setting an inherited fill to its visible value is a no-op', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await changeHistorySentinelWidth(harness, 121);
      await selectInstance(harness, 'Instance A');
      await setFillItem(harness, 1, { color: '#ff0000' });
      await harness.input.keyboard.press('Meta+z');
      await selectHistorySentinel(harness);
      await (await harness.editor.property('Width')).waitForValue('120');
      await selectMain(harness);
      await setFills(harness, OVERRIDE_COLLECTIONS.greenFills);
      await selectInstance(harness, 'Instance A');
      await expectFills(harness, OVERRIDE_COLLECTIONS.greenFills);
    });
  });

  it('CMP-OVR-005 — manually restoring main stroke values retains the override', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);
      await setStrokes(harness, OVERRIDE_COLLECTIONS.baseStrokes);
      await selectMain(harness);
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
      await selectInstance(harness, 'Instance A');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.baseStrokes);
    });
  });

  it('CMP-OVR-006 — temporary equality with main effects retains the override', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setEffects(harness, OVERRIDE_COLLECTIONS.customEffectsB);
      await selectMain(harness);
      await setEffects(harness, OVERRIDE_COLLECTIONS.customEffectsB);
      await setEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);
      await selectInstance(harness, 'Instance A');
      await expectEffects(harness, OVERRIDE_COLLECTIONS.customEffectsB);
    });
  });
});
