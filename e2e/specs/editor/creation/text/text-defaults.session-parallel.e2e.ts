import {
  BASELINE_TEXT_DEFAULTS,
  BOLD_30_TEXT_DEFAULTS,
  TEXT_FIXTURE,
  createTextAndExpectDefaults,
  enterTextFixture,
  prepareIndependentTextCase,
  prepareTextDefaultsProbeSurface,
  runTextCreationCase,
} from './_textDefaultsTestKit.ts';

describe('editor text creation defaults — parallel sessions', () => {
  it('TXT-DEF-043 — simultaneous web contexts keep independent snapshots', async () => {
    await runTextCreationCase(async (harness) => {
      const primary = await harness.app.session.contexts.current();
      let independent: string | null = null;
      try {
        await prepareIndependentTextCase(harness);
        await enterTextFixture(harness, TEXT_FIXTURE.bold30);
        await harness.input.keyboard.press('Escape');

        independent = await harness.app.session.contexts.openIndependent();
        await prepareTextDefaultsProbeSurface(harness, {
          sessionStorage: 'preserve',
        });
        await createTextAndExpectDefaults(harness, BASELINE_TEXT_DEFAULTS, {
          slot: 'primary',
          isolation: 'in-place',
        });
        await harness.input.keyboard.press('Escape');

        await harness.app.session.contexts.switchTo(primary);
        await prepareTextDefaultsProbeSurface(harness, {
          sessionStorage: 'preserve',
        });
        await createTextAndExpectDefaults(harness, BOLD_30_TEXT_DEFAULTS, {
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
