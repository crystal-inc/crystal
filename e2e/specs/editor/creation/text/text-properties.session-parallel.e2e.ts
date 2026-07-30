import {
  BASELINE_TEXT_PROPERTIES,
  BOLD_30_TEXT_PROPERTIES,
  TEXT_FIXTURE,
  createTextAndExpectProperties,
  enterTextFixture,
  prepareIndependentTextCase,
  prepareTextPropertiesProbeSurface,
  runTextCreationCase,
} from './_textPropertiesTestKit.ts';

describe('editor text creation properties — parallel sessions', () => {
  it('TXT-DEF-043 — simultaneous web contexts keep independent snapshots', async () => {
    await runTextCreationCase(async (harness) => {
      const primary = await harness.app.session.contexts.current();
      let independent: string | null = null;
      try {
        await prepareIndependentTextCase(harness);
        await enterTextFixture(harness, TEXT_FIXTURE.bold30);
        await harness.input.keyboard.press('Escape');

        independent = await harness.app.session.contexts.openIndependent();
        await prepareTextPropertiesProbeSurface(harness, {
          sessionStorage: 'preserve',
        });
        await createTextAndExpectProperties(harness, BASELINE_TEXT_PROPERTIES, {
          slot: 'primary',
          isolation: 'in-place',
        });
        await harness.input.keyboard.press('Escape');

        await harness.app.session.contexts.switchTo(primary);
        await prepareTextPropertiesProbeSurface(harness, {
          sessionStorage: 'preserve',
        });
        await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
          slot: 'secondary',
          isolation: 'in-place',
        });
      } finally {
        if (independent !== null) {
          try {
            await harness.app.session.contexts.switchTo(independent);
            await harness.app.session.contexts.closeCurrent();
            await harness.app.session.contexts.switchTo(primary);
          } catch {
            // Preserve the primary assertion or driver failure.
          }
        }
      }
    });
  });
});
