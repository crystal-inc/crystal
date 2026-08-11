import {
  OVERRIDE_COLLECTIONS,
  expectEffects,
  expectFills,
  expectStrokes,
  runInstancePropertyOverrideCase,
  selectInstance,
  selectMain,
  setEffectItem,
  setEffects,
  setFillItem,
  setFills,
  setStrokes,
} from './_instancePropertyOverridesTestKit.ts';

describe('editor component instance property overrides — collections', () => {
  it('CMP-OVR-007 — editing one fill overrides the complete fill collection', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setFillItem(harness, 1, { color: '#0000ff' });
      await selectMain(harness);
      await setFills(harness, OVERRIDE_COLLECTIONS.mainFillsChangedBoth);
      await selectInstance(harness, 'Instance A');
      await expectFills(harness, OVERRIDE_COLLECTIONS.instanceABlueFirstFill);
    });
  });

  it('CMP-OVR-008 — adding a main stroke skips an overridden instance', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectMain(harness);
      await harness.editor.appearance('stroke').item(2).remove();
      await harness.editor.appearance('stroke').waitForCount(1);
      await selectInstance(harness, 'Instance B');
      await setStrokes(harness, OVERRIDE_COLLECTIONS.customSingleStrokeB);
      await selectMain(harness);
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainTwoStrokesAfterAdd);
      await selectInstance(harness, 'Instance A');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.mainTwoStrokesAfterAdd);
      await selectInstance(harness, 'Instance B');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.customSingleStrokeB);
    });
  });

  it('CMP-OVR-009 — removing a main effect skips an overridden instance', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance B');
      await setEffectItem(harness, 1, { radius: 18 });
      await selectMain(harness);
      await harness.editor.appearance('effect').item(2).remove();
      await harness.editor.appearance('effect').waitForCount(1);
      await selectInstance(harness, 'Instance A');
      await expectEffects(harness, OVERRIDE_COLLECTIONS.mainSingleEffect);
      await selectInstance(harness, 'Instance B');
      await expectEffects(
        harness,
        OVERRIDE_COLLECTIONS.instanceBCompleteEffects,
      );
    });
  });

  it('CMP-OVR-010 — appearance property families inherit independently', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setFills(harness, OVERRIDE_COLLECTIONS.blueFills);
      await selectMain(harness);
      await setFills(harness, OVERRIDE_COLLECTIONS.greenFills);
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
      await setEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);
      await selectInstance(harness, 'Instance A');
      await expectFills(harness, OVERRIDE_COLLECTIONS.blueFills);
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
      await expectEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);
    });
  });
});
