import {
  BOLD_30_TEXT_PROPERTIES,
  TEXT_FIXTURE,
  createTextAndExpectProperties,
  enterTextFixture,
  prepareIndependentTextCase,
  prepareTextPropertiesProbeSurface,
  runTextCreationCase,
} from './_textPropertiesTestKit.ts';

describe('editor text creation properties — current-session reload', () => {
  it('TXT-DEF-039 — an in-place reload preserves the captured session snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.bold30);
      await harness.input.keyboard.press('Escape');

      await harness.app.session.reloadCurrentSession();
      await prepareTextPropertiesProbeSurface(harness, {
        sessionStorage: 'preserve',
      });

      await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });
});
