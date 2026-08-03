import {
  OVERRIDE_COLLECTIONS,
  OVERRIDE_FIXTURE,
  expectEffects,
  expectFills,
  expectStrokes,
  runInstancePropertyOverrideCase,
  selectInstance,
  selectMain,
  setEffects,
  setFills,
  setStrokes,
} from './_instancePropertyOverridesTestKit.ts';

describe('editor component instance property overrides — propagation', function () {
  this.timeout(120_000);

  it('CMP-OVR-001 — main fill changes propagate only to inheriting instances', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectMain(harness);
      await setFills(harness, OVERRIDE_COLLECTIONS.greenFills);
      for (const name of OVERRIDE_FIXTURE.instances) {
        await selectInstance(harness, name);
        await expectFills(harness, OVERRIDE_COLLECTIONS.greenFills);
      }
    });
  });

  it('CMP-OVR-002 — a stroke override affects only one instance', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance B');
      await setStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);
      await selectMain(harness);
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.baseStrokes);
      await setStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
      await selectInstance(harness, 'Instance A');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
      await selectInstance(harness, 'Instance B');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.customStrokesB);
      await selectInstance(harness, 'Instance C');
      await expectStrokes(harness, OVERRIDE_COLLECTIONS.mainStrokesC);
    });
  });

  it('CMP-OVR-003 — instances retain different effect overrides', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectInstance(harness, 'Instance A');
      await setEffects(harness, OVERRIDE_COLLECTIONS.customEffectsA);
      await selectInstance(harness, 'Instance B');
      await setEffects(harness, OVERRIDE_COLLECTIONS.customEffectsB);
      await selectMain(harness);
      await setEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);
      await selectInstance(harness, 'Instance A');
      await expectEffects(harness, OVERRIDE_COLLECTIONS.customEffectsA);
      await selectInstance(harness, 'Instance B');
      await expectEffects(harness, OVERRIDE_COLLECTIONS.customEffectsB);
      await selectInstance(harness, 'Instance C');
      await expectEffects(harness, OVERRIDE_COLLECTIONS.mainEffectsC);
    });
  });
});
