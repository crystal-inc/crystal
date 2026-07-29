import type { TextDefaultsExpectation } from './_textDefaultsTestKit.ts';
import {
  BASELINE_TEXT_DEFAULTS,
  TEXT_FIXTURE,
  createTextAndExpectDefaults,
  enterTextFixture,
  prepareIndependentTextCase,
  runTextCreationCase,
  withFontSize,
} from './_textDefaultsTestKit.ts';

type EditableUnitCase = Readonly<{
  property: 'Line height' | 'Letter spacing';
  input: string;
  visible: string;
  expected: TextDefaultsExpectation;
}>;

const UNIT_CASES: readonly EditableUnitCase[] = [
  {
    property: 'Line height',
    input: '100',
    visible: '100',
    expected: {
      ...BASELINE_TEXT_DEFAULTS,
      lineHeight: { unit: 'px', value: 100 },
    },
  },
  {
    property: 'Line height',
    input: '100%',
    visible: '100%',
    expected: {
      ...BASELINE_TEXT_DEFAULTS,
      lineHeight: { unit: 'percent', value: 100 },
    },
  },
  {
    property: 'Letter spacing',
    input: '5',
    visible: '5',
    expected: {
      ...BASELINE_TEXT_DEFAULTS,
      letterSpacing: { unit: 'px', value: 5 },
    },
  },
  {
    property: 'Letter spacing',
    input: '5%',
    visible: '5%',
    expected: {
      ...BASELINE_TEXT_DEFAULTS,
      letterSpacing: { unit: 'percent', value: 5 },
    },
  },
];

async function editBaselineText(
  action: (
    harness: Parameters<typeof prepareIndependentTextCase>[0],
  ) => Promise<void>,
): Promise<void> {
  await runTextCreationCase(async (harness) => {
    await prepareIndependentTextCase(harness);
    await enterTextFixture(harness, TEXT_FIXTURE.baseline);
    await action(harness);
  });
}

describe('editor text creation defaults — exact values', () => {
  for (const valueCase of UNIT_CASES) {
    it(`TXT-DEF-022 — preserves ${valueCase.property} ${valueCase.input} with its unit`, async () => {
      await editBaselineText(async (harness) => {
        const property = await harness.editor.property(valueCase.property);
        await property.setValue(valueCase.input);
        await property.waitForValue(valueCase.visible);

        await createTextAndExpectDefaults(harness, valueCase.expected, {
          slot: 'primary',
          isolation: 'preserve-reset',
        });
      });
    });
  }

  it('TXT-DEF-022 — captures horizontal center and vertical middle independently', async () => {
    await editBaselineText(async (harness) => {
      await (
        await harness.editor.property('Horizontal alignment: center')
      ).click();
      await (
        await harness.editor.property('Vertical alignment: middle')
      ).click();

      await createTextAndExpectDefaults(
        harness,
        {
          ...BASELINE_TEXT_DEFAULTS,
          horizontalAlignment: 'center',
          verticalAlignment: 'middle',
        },
        {
          slot: 'primary',
          isolation: 'preserve-reset',
        },
      );
    });
  });

  it('TXT-DEF-022 — captures horizontal right and vertical top independently', async () => {
    await editBaselineText(async (harness) => {
      await (
        await harness.editor.property('Horizontal alignment: right')
      ).click();
      await (await harness.editor.property('Vertical alignment: top')).click();

      await createTextAndExpectDefaults(
        harness,
        {
          ...BASELINE_TEXT_DEFAULTS,
          horizontalAlignment: 'right',
          verticalAlignment: 'top',
        },
        {
          slot: 'primary',
          isolation: 'preserve-reset',
        },
      );
    });
  });

  for (const fontSizeCase of [
    { input: 16.5, expected: 16.5 },
    { input: 200_000, expected: 100_000 },
    { input: 0, expected: 1 },
  ] as const) {
    it(`TXT-DEF-023 — canonicalizes font size ${fontSizeCase.input} to ${fontSizeCase.expected}`, async () => {
      await editBaselineText(async (harness) => {
        const fontSize = await harness.editor.property('Size');
        await fontSize.setNumber(fontSizeCase.input);
        await fontSize.waitForValue(String(fontSizeCase.expected));

        await createTextAndExpectDefaults(
          harness,
          withFontSize(fontSizeCase.expected),
          {
            slot: 'primary',
            isolation: 'preserve-reset',
          },
        );
      });
    });
  }
});
