import { expect } from '@wdio/globals';

import type { Harness } from '../../../../harness/index.ts';
import {
  BASELINE_TEXT_PROPERTIES,
  BOLD_30_TEXT_PROPERTIES,
  TEXT_FIXTURE,
  createTextAndExpectProperties,
  enterTextFixture,
  prepareIndependentTextCase,
  runTextCreationCase,
  withFontSize,
} from './_textPropertiesTestKit.ts';

const TYPOGRAPHY_TEXT_PROPERTIES = {
  fontFamily: 'Inter',
  fontWeight: 600,
  fontSize: 36,
  lineHeight: { unit: 'px', value: 42 },
  letterSpacing: { unit: 'percent', value: 2 },
  horizontalAlignment: 'center',
  verticalAlignment: 'middle',
} as const;

async function seedProperties(
  harness: Harness,
  fixture: string,
): Promise<void> {
  await enterTextFixture(harness, fixture);
  await harness.input.keyboard.press('Escape');
}

async function expectStickyBindingsRemoved(harness: Harness): Promise<void> {
  for (const property of [
    'Token binding: Size',
    'Token binding: Line height',
    'Token binding: Letter spacing',
  ]) {
    expect(await (await harness.editor.property(property)).value()).toBe(
      'unbound',
    );
  }
}

describe('editor text creation properties — bindings and exclusions', () => {
  it('TXT-DEF-025 — resolves one uniform token source and creates raw properties', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.token);

      await createTextAndExpectProperties(harness, withFontSize(50), {
        slot: 'primary',
        isolation: 'preserve-reset',
      });
      await expectStickyBindingsRemoved(harness);
    });
  });

  for (const fixture of [
    TEXT_FIXTURE.differentTokensSame50,
    TEXT_FIXTURE.tokenAndLiteral50,
  ]) {
    it(`TXT-DEF-026 — treats ${fixture} as mixed provenance even when resolved values match`, async () => {
      await runTextCreationCase(async (harness) => {
        await prepareIndependentTextCase(harness);
        await seedProperties(harness, TEXT_FIXTURE.bold30);
        await enterTextFixture(harness, fixture);

        await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
          slot: 'primary',
          isolation: 'preserve-reset',
        });
      });
    });
  }

  it('TXT-DEF-027 — an unresolvable token preserves the previous complete snapshot', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await seedProperties(harness, TEXT_FIXTURE.bold30);
      await enterTextFixture(harness, TEXT_FIXTURE.unresolvableToken);

      await createTextAndExpectProperties(harness, BOLD_30_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'preserve-reset',
      });
    });
  });

  it('TXT-DEF-028 — resolves a typography token to the seven raw creation fields', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.typography);

      await createTextAndExpectProperties(harness, TYPOGRAPHY_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'preserve-reset',
      });
      await expectStickyBindingsRemoved(harness);
    });
  });

  it('TXT-DEF-029 — properties outside the seven-field snapshot do not propagate', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.excludedProperties);

      await createTextAndExpectProperties(harness, BASELINE_TEXT_PROPERTIES, {
        slot: 'primary',
        isolation: 'preserve-reset',
      });
      await (
        await harness.editor.property('Show advanced text options')
      ).click();

      for (const property of [
        'Decoration: None',
        'List style: No list',
        'Truncate text: No truncation',
      ]) {
        expect(await (await harness.editor.property(property)).value()).toBe(
          'selected',
        );
      }
      expect(await (await harness.editor.property('Case')).value()).toBe(
        'none',
      );
      expect(
        await (await harness.editor.property('Paragraph spacing')).value(),
      ).toBe('0');
    });
  });
});
