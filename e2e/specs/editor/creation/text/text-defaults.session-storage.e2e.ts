import {
  BASELINE_TEXT_DEFAULTS,
  BOLD_30_TEXT_DEFAULTS,
  TEXT_FIXTURE,
  createTextAndExpectDefaults,
  enterTextFixture,
  prepareBaselineTextSession,
  prepareIndependentTextCase,
  prepareTextDefaultsProbeSurface,
  runTextCreationCase,
} from './_textDefaultsTestKit.ts';
import { createHarness, type Harness } from '../../../../harness/index.ts';

const TEXT_DEFAULTS_STORAGE_KEY = 'editor:textCreationDefaults';

async function installStoredPayload(serialized: string): Promise<Harness> {
  const harness = createHarness();
  await harness.app.prepareScenario('empty');
  await harness.app.session.storage.set(TEXT_DEFAULTS_STORAGE_KEY, serialized);
  await harness.app.session.reloadCurrentSession();
  await prepareTextDefaultsProbeSurface(harness, {
    sessionStorage: 'preserve',
  });
  return harness;
}

describe('editor text creation defaults — session storage failures', () => {
  it('TXT-DEF-040 — unavailable reads fall back atomically to the baseline', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareBaselineTextSession(harness);
      await harness.app.session.reloadCurrentSession();
      await prepareTextDefaultsProbeSurface(harness, {
        sessionStorage: 'preserve',
      });

      await harness.app.session.storage.withFaults(
        { read: true, write: false },
        () =>
          createTextAndExpectDefaults(harness, BASELINE_TEXT_DEFAULTS, {
            slot: 'primary',
            isolation: 'in-place',
          }),
      );
    });
  });

  it('TXT-DEF-040 — unavailable writes keep the captured snapshot in memory until reload', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);

      await harness.app.session.storage.withFaults(
        { read: false, write: true },
        async () => {
          await enterTextFixture(harness, TEXT_FIXTURE.bold30);
          await harness.input.keyboard.press('Escape');
          await createTextAndExpectDefaults(harness, BOLD_30_TEXT_DEFAULTS, {
            slot: 'primary',
            isolation: 'in-place',
          });
          await createTextAndExpectDefaults(harness, BOLD_30_TEXT_DEFAULTS, {
            slot: 'secondary',
            isolation: 'in-place',
          });
        },
      );

      await harness.app.session.reloadCurrentSession();
      await prepareTextDefaultsProbeSurface(harness, {
        sessionStorage: 'preserve',
      });
      await createTextAndExpectDefaults(harness, BASELINE_TEXT_DEFAULTS, {
        slot: 'tertiary',
        isolation: 'in-place',
      });
    });
  });

  for (const invalidPayload of [
    {
      name: 'malformed JSON',
      serialized: '{broken',
    },
    {
      name: 'an incomplete snapshot',
      serialized: JSON.stringify({
        version: 1,
        value: { fontFamily: 'Inter' },
      }),
    },
    {
      name: 'an unknown version',
      serialized: JSON.stringify({
        version: 2,
        value: BOLD_30_TEXT_DEFAULTS,
      }),
    },
    {
      name: 'an out-of-range snapshot',
      serialized: JSON.stringify({
        version: 1,
        value: {
          ...BOLD_30_TEXT_DEFAULTS,
          fontSize: 100_001,
        },
      }),
    },
  ]) {
    it(`TXT-DEF-040 — ${invalidPayload.name} falls back as one invalid payload`, async () => {
      const harness = await installStoredPayload(invalidPayload.serialized);
      try {
        await createTextAndExpectDefaults(harness, BASELINE_TEXT_DEFAULTS, {
          slot: 'primary',
          isolation: 'in-place',
        });
      } finally {
        try {
          await harness.input.releaseAll();
        } catch {
          // Preserve the primary test failure if the driver is unavailable.
        }
      }
    });
  }
});
