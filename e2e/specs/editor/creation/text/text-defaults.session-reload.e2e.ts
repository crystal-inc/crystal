import {
  BOLD_30_TEXT_DEFAULTS,
  TEXT_FIXTURE,
  createTextAndExpectDefaults,
  enterTextFixture,
  prepareIndependentTextCase,
  runTextCreationCase,
} from './_textDefaultsTestKit.ts';

describe('editor text creation defaults — current-session reload', () => {
  it('TXT-DEF-039 — an in-place reload preserves the captured session snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.bold30);
      await harness.input.keyboard.press('Escape');

      await harness.app.session.reloadCurrentSession();

      await createTextAndExpectDefaults(harness, BOLD_30_TEXT_DEFAULTS);
    });
  });
});
