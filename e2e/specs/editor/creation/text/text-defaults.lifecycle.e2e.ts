import {
  BASELINE_TEXT_DEFAULTS,
  SIZE_40_TEXT_DEFAULTS,
  TEXT_FIXTURE,
  createTextAndExpectDefaults,
  enterTextFixture,
  prepareIndependentTextCase,
  runTextCreationCase,
} from './_textDefaultsTestKit.ts';

describe('editor text creation defaults — undo and redo lifecycle', () => {
  it('TXT-DEF-018 — undo while text editing is active captures the restored style', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.baseline);

      const fontSize = await harness.editor.property('Size');
      await fontSize.setNumber(40);
      await fontSize.waitForValue('40');
      await harness.input.keyboard.press('Meta+z');
      await fontSize.waitForValue('16');

      await createTextAndExpectDefaults(harness, BASELINE_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'preserve-reset',
      });
    });
  });

  it('TXT-DEF-018 — redo while text editing is active captures the redone style', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.baseline);

      const fontSize = await harness.editor.property('Size');
      await fontSize.setNumber(40);
      await fontSize.waitForValue('40');
      await harness.input.keyboard.press('Meta+z');
      await fontSize.waitForValue('16');
      await harness.input.keyboard.press('Meta+Shift+z');
      await fontSize.waitForValue('40');

      await createTextAndExpectDefaults(harness, SIZE_40_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'preserve-reset',
      });
    });
  });

  it('TXT-DEF-019 — undo after leaving text editing cannot rewind the captured snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.baseline);

      const fontSize = await harness.editor.property('Size');
      await fontSize.setNumber(40);
      await fontSize.waitForValue('40');
      await harness.input.keyboard.press('Escape');
      await harness.input.keyboard.press('Meta+z');

      await createTextAndExpectDefaults(harness, SIZE_40_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });
});
