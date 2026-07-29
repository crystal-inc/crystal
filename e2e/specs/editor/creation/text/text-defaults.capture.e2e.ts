import {
  BOLD_30_TEXT_DEFAULTS,
  REGULAR_12_TEXT_DEFAULTS,
  SIZE_18_TEXT_DEFAULTS,
  SIZE_30_TEXT_DEFAULTS,
  SIZE_40_TEXT_DEFAULTS,
  TEXT_DEFAULTS_PROBE_SLOTS,
  TEXT_FIXTURE,
  TEXT_PROBE,
  canvasScreenPoint,
  createTextAndExpectDefaults,
  enterTextFixture,
  prepareIndependentTextCase,
  runTextCreationCase,
} from './_textDefaultsTestKit.ts';

describe('editor text creation defaults — active capture', () => {
  it('TXT-DEF-003 + TXT-DEF-036 — captures unchanged text and preserves it across a direct page switch', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.bold30);

      await harness.editor.selectPage('Page 2');
      await harness.editor.selectPage('Page 1');

      await createTextAndExpectDefaults(harness, BOLD_30_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-002 range + TXT-DEF-017 — a backward uniform range survives a later mixed whole-node source', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.mixedInline);

      await harness.editor.text.selectRange(3, 0);
      await harness.input.keyboard.press('Escape');
      await harness.input.keyboard.press('Escape');

      await createTextAndExpectDefaults(harness, SIZE_40_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-002 — a collapsed cursor in the middle resolves the character to its left', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.mixedInline);

      await harness.editor.text.placeCursor(3);
      const empty = await canvasScreenPoint(harness, TEXT_PROBE.emptyExit);
      await harness.editor.clickCanvas(empty);

      await createTextAndExpectDefaults(harness, SIZE_40_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-002 — text offset zero resolves the first character to its right', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.mixedInline);

      await harness.editor.text.placeCursor(0);
      const rectangle = await harness.editor.node(
        TEXT_FIXTURE.nonTextRectangle,
      );
      await rectangle.click();

      await createTextAndExpectDefaults(harness, SIZE_40_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-002 — the beginning of a later logical line resolves that line, not the previous newline', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.mixedLines);

      await harness.editor.text.placeCursor(0);
      await harness.editor.text.moveCursor('down');
      await harness.input.keyboard.press('Escape');

      await createTextAndExpectDefaults(harness, SIZE_18_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-005 — an empty new text captures its current stored typing style', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);

      const click = await canvasScreenPoint(
        harness,
        TEXT_DEFAULTS_PROBE_SLOTS.primary,
      );
      await harness.editor.selectTool('text');
      await harness.editor.clickCanvas(click);
      await harness.editor.text.waitForActive();
      const fontSize = await harness.editor.property('Size');
      await fontSize.setNumber(30);
      await fontSize.waitForValue('30');
      await harness.input.keyboard.press('Escape');

      await createTextAndExpectDefaults(harness, SIZE_30_TEXT_DEFAULTS, {
        slot: 'secondary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-005 — deleting all content keeps the current stored marks as the next default', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.bold30);

      await harness.editor.text.selectAll();
      await harness.editor.text.deleteSelection();
      await harness.input.keyboard.press('Escape');

      await createTextAndExpectDefaults(harness, BOLD_30_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-007 — a local style edit and typing are captured before a tool switch', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.baseline);

      const fontSize = await harness.editor.property('Size');
      await fontSize.setNumber(30);
      await fontSize.waitForValue('30');
      await harness.editor.text.type('X');

      await createTextAndExpectDefaults(harness, SIZE_30_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'preserve-reset',
      });

      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.baseline);

      const repeatedFontSize = await harness.editor.property('Size');
      await repeatedFontSize.setNumber(30);
      await repeatedFontSize.waitForValue('30');
      await harness.editor.text.type('X');
      await harness.editor.selectTool('rectangle');
      await harness.editor.text.waitForInactive();

      await createTextAndExpectDefaults(harness, SIZE_30_TEXT_DEFAULTS, {
        slot: 'secondary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-008 + TXT-DEF-021 — direct A-to-B editing replaces the complete snapshot instead of merging', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.bold30);

      const next = await harness.editor.node(TEXT_FIXTURE.regular12);
      await next.doubleClick();
      await next.doubleClick();
      await harness.editor.text.waitForActive();
      await harness.editor.waitForSelectedNames([TEXT_FIXTURE.regular12]);

      await createTextAndExpectDefaults(harness, REGULAR_12_TEXT_DEFAULTS, {
        slot: 'primary',
        isolation: 'preserve-reset',
      });
    });
  });
});
