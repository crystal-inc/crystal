import {
  BOLD_30_TEXT_PROPERTIES,
  REGULAR_12_TEXT_PROPERTIES,
  SIZE_40_TEXT_PROPERTIES,
  SIZE_44_TEXT_PROPERTIES,
  TEXT_FIXTURE,
  createTextAndExpectProperties,
  enterTextFixture,
  prepareIndependentTextCase,
  runTextCreationCase,
} from './_textPropertiesTestKit.ts';

async function selectNode(
  harness: Parameters<typeof prepareIndependentTextCase>[0],
  name: string,
  options: { add?: boolean } = {},
): Promise<void> {
  const node = await harness.editor.node(name);
  await node.click(options.add ? { whileHolding: ['Shift'] } : undefined);
}

async function seedFromFixture(
  harness: Parameters<typeof prepareIndependentTextCase>[0],
  name: string,
): Promise<void> {
  await enterTextFixture(harness, name);
  await harness.input.keyboard.press('Escape');
}

describe('editor text creation properties — canvas selection', () => {
  it('TXT-DEF-004 + TXT-DEF-037 — selection is captured before its source is deleted', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await selectNode(harness, TEXT_FIXTURE.bold30);
      await harness.editor.waitForSelectedNames([TEXT_FIXTURE.bold30]);
      await harness.input.keyboard.press('Backspace');

      await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-006 — equal text nodes in a multi-selection capture one common snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await selectNode(harness, TEXT_FIXTURE.same44A);
      await selectNode(harness, TEXT_FIXTURE.same44B, { add: true });
      await harness.editor.waitForSelectedNames([
        TEXT_FIXTURE.same44A,
        TEXT_FIXTURE.same44B,
      ]);

      await createTextAndExpectProperties(harness, SIZE_44_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-010 — a mixed editor range cannot overwrite a seeded snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedFromFixture(harness, TEXT_FIXTURE.bold30);
      await enterTextFixture(harness, TEXT_FIXTURE.mixedInline);
      await harness.editor.text.dragSelect(
        { x: 0.55, y: 0.5 },
        { x: 0, y: 0.5 },
      );
      await harness.editor.text.waitForRange(0, 5);
      await harness.input.keyboard.press('Escape');

      await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-011 — a mixed whole-editor selection cannot overwrite a seeded snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedFromFixture(harness, TEXT_FIXTURE.bold30);
      await enterTextFixture(harness, TEXT_FIXTURE.mixedLines);
      await harness.editor.text.selectAll();
      await harness.input.keyboard.press('Escape');

      await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-012 — a mixed whole text node on canvas cannot overwrite a seeded snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedFromFixture(harness, TEXT_FIXTURE.bold30);
      await selectNode(harness, TEXT_FIXTURE.mixedInline);
      await harness.editor.waitForSelectedNames([TEXT_FIXTURE.mixedInline]);

      await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-013 + TXT-DEF-014 — a valid source survives a later mixed select-all', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await selectNode(harness, TEXT_FIXTURE.mixedInline);
      await selectNode(harness, TEXT_FIXTURE.bold30);
      await harness.editor.waitForSelectedNames([TEXT_FIXTURE.bold30]);
      await harness.input.keyboard.press('Meta+a');

      await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-024 — one mixed field rejects the complete snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedFromFixture(harness, TEXT_FIXTURE.bold30);
      await selectNode(harness, TEXT_FIXTURE.mixedLineHeight);
      await harness.editor.waitForSelectedNames([TEXT_FIXTURE.mixedLineHeight]);

      await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-016 — a non-text-only selection leaves text properties unchanged', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.mixedInline);
      await harness.editor.text.placeCursor(3);
      await harness.input.keyboard.press('Escape');
      await selectNode(harness, TEXT_FIXTURE.nonTextRectangle);

      await createTextAndExpectProperties(harness, SIZE_40_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });

  it('TXT-DEF-038 — a text plus non-text selection ignores the non-text node', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await selectNode(harness, TEXT_FIXTURE.regular12);
      await selectNode(harness, TEXT_FIXTURE.nonTextRectangle, { add: true });
      await harness.editor.waitForSelectedNames([
        TEXT_FIXTURE.regular12,
        TEXT_FIXTURE.nonTextRectangle,
      ]);

      await createTextAndExpectProperties(harness, REGULAR_12_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });
});
import { browser } from '@wdio/globals';
