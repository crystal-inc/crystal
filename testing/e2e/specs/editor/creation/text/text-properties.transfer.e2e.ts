import {
  BOLD_30_TEXT_PROPERTIES,
  SIZE_18_TEXT_PROPERTIES,
  SIZE_40_TEXT_PROPERTIES,
  TEXT_PROPERTIES_PROBE_SLOTS,
  TEXT_FIXTURE,
  canvasScreenPoint,
  createTextAndExpectProperties,
  enterTextFixture,
  expectTextProperties,
  prepareIndependentTextCase,
  runTextCreationCase,
} from './_textPropertiesTestKit.ts';

const EXTERNAL_RICH_TEXT = {
  plainText: 'PASTED',
  html: '<strong style="color: red; font-size: 77px">PASTED</strong>',
} as const;

async function seedBold30(
  harness: Parameters<typeof prepareIndependentTextCase>[0],
): Promise<void> {
  await enterTextFixture(harness, TEXT_FIXTURE.bold30);
  await harness.input.keyboard.press('Escape');
}

async function selectMixedTextSource(
  harness: Parameters<typeof prepareIndependentTextCase>[0],
): Promise<void> {
  await (await harness.editor.node(TEXT_FIXTURE.mixedInline)).click();
  await harness.editor.waitForSelectedNames([TEXT_FIXTURE.mixedInline]);
}

async function expectSelectedMixedSourceTypography(
  harness: Parameters<typeof prepareIndependentTextCase>[0],
): Promise<void> {
  await harness.input.keyboard.press('Enter');
  await harness.editor.text.waitForActive();
  await harness.editor.text.placeCursor(3);
  await expectTextProperties(harness, SIZE_40_TEXT_PROPERTIES);
  await harness.editor.text.placeCursor(5);
  await expectTextProperties(harness, SIZE_18_TEXT_PROPERTIES);
}

describe('editor text creation properties — transfer', () => {
  it('TXT-DEF-032 — duplicate preserves the source typography instead of applying sticky properties', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedBold30(harness);
      await selectMixedTextSource(harness);

      await harness.input.keyboard.press('Meta+d');
      await harness.editor.waitForSelectedNames([
        `${TEXT_FIXTURE.mixedInline} 1`,
      ]);
      await expectSelectedMixedSourceTypography(harness);
    });
  });

  it('TXT-DEF-032 — internal copy and paste preserves the source typography', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedBold30(harness);
      await selectMixedTextSource(harness);

      await harness.input.keyboard.press('Meta+c');
      await harness.input.keyboard.press('Meta+v');
      await harness.editor.waitForSelectedNames([
        `${TEXT_FIXTURE.mixedInline} 1`,
      ]);
      await expectSelectedMixedSourceTypography(harness);
    });
  });

  it('TXT-DEF-036 — external rich paste on canvas creates plain text with global properties', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedBold30(harness);
      await harness.clipboard.stageExternal(EXTERNAL_RICH_TEXT);
      const pasteAt = await canvasScreenPoint(
        harness,
        TEXT_PROPERTIES_PROBE_SLOTS.primary,
      );
      await harness.editor.clickCanvas(pasteAt);

      await harness.clipboard.paste();
      await harness.editor.waitForSelectedNames(['Text 1']);
      await expectTextProperties(harness, BOLD_30_TEXT_PROPERTIES);
      await harness.input.keyboard.press('Enter');
      await harness.editor.text.waitForActive();
      await harness.editor.text.waitForContent(EXTERNAL_RICH_TEXT.plainText);
    });
  });

  it('TXT-DEF-036 — external rich paste in active editing uses and captures the local typing style', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedBold30(harness);
      await harness.clipboard.stageExternal(EXTERNAL_RICH_TEXT);
      await enterTextFixture(harness, TEXT_FIXTURE.mixedInline);
      await harness.editor.text.placeCursor(3);

      await harness.clipboard.paste();
      await harness.editor.text.waitForContent('ABCPASTEDDEF');
      await expectTextProperties(harness, SIZE_40_TEXT_PROPERTIES);

      await createTextAndExpectProperties(harness, SIZE_40_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'preserve-reset',
      });
    });
  });
});
