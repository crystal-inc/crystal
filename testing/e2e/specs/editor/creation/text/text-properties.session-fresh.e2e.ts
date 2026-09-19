import {
  BASELINE_TEXT_PROPERTIES,
  TEXT_FIXTURE,
  createTextAndExpectProperties,
  enterTextFixture,
  prepareIndependentTextCase,
  prepareTextPropertiesProbeSurface,
  runTextCreationCase,
} from './_textPropertiesTestKit.ts';

describe('editor text creation properties — fresh session', () => {
  it('TXT-DEF-042 — a genuinely fresh application context uses the baseline', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.bold30);
      await harness.input.keyboard.press('Escape');

      await harness.app.session.startFresh();
      await prepareTextPropertiesProbeSurface(harness, {
        sessionStorage: 'preserve',
      });

      await createTextAndExpectProperties(harness, BASELINE_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });
});
