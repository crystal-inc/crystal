import {
  BASELINE_TEXT_DEFAULTS,
  TEXT_FIXTURE,
  createTextAndExpectDefaults,
  enterTextFixture,
  prepareIndependentTextCase,
  prepareTextDefaultsProbeSurface,
  runTextCreationCase,
} from './_textDefaultsTestKit.ts';

describe('editor text creation defaults — fresh session', () => {
  it('TXT-DEF-042 — a genuinely fresh application context uses the baseline', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.bold30);
      await harness.input.keyboard.press('Escape');

      await harness.app.session.startFresh();
      await prepareTextDefaultsProbeSurface(harness, {
        sessionStorage: 'preserve',
      });

      await createTextAndExpectDefaults(harness, BASELINE_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });
});
