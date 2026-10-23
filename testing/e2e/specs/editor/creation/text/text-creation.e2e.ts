import { expect } from '@wdio/globals';

import {
  BASELINE_TEXT_PROPERTIES,
  BOLD_30_TEXT_PROPERTIES,
  TEXT_PROPERTIES_PROBE_SLOTS,
  TEXT_FIXTURE,
  TEXT_PROBE,
  canvasScreenPoint,
  expectTextProperties,
  prepareBaselineTextSession,
  prepareIndependentTextCase,
  runTextCreationCase,
  waitForNumericProperty,
} from './_textPropertiesTestKit.ts';

const INTER_16_AUTO_LINE_HEIGHT = 19;

describe('editor text creation', () => {
  it('CMN-CREATE-TEXT + TXT-DEF-001 — creates baseline auto-sized text from a top-left click', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareBaselineTextSession(harness);

      const click = await canvasScreenPoint(harness, TEXT_PROBE.click);
      await harness.editor.selectTool('text');
      await harness.editor.clickCanvas(click);

      await harness.editor.text.waitForActive();
      await harness.editor.waitForSelectedNames(['Text 1']);
      await harness.editor.waitForPosition(TEXT_PROBE.click);
      expect(await harness.editor.position()).toEqual(TEXT_PROBE.click);
      expect(
        await waitForNumericProperty(
          harness,
          'Width',
          (width) => width === 0,
          'new click-created text to have zero initial width',
        ),
      ).toBe(0);
      expect(
        await waitForNumericProperty(
          harness,
          'Height',
          (height) => height === INTER_16_AUTO_LINE_HEIGHT,
          'new click-created text height to follow baseline line height',
        ),
      ).toBe(INTER_16_AUTO_LINE_HEIGHT);
      await expectTextProperties(harness, BASELINE_TEXT_PROPERTIES);

      await harness.editor.text.type('Hello');
      expect(
        await waitForNumericProperty(
          harness,
          'Width',
          (width) => width > 0,
          'click-created text width to grow with content',
        ),
      ).toBeGreaterThan(0);
      expect(
        await waitForNumericProperty(
          harness,
          'Height',
          (height) => height >= INTER_16_AUTO_LINE_HEIGHT,
          'click-created text height to remain content-driven',
        ),
      ).toBeGreaterThanOrEqual(INTER_16_AUTO_LINE_HEIGHT);
      await harness.editor.text.waitForActive();
    });
  });

  it('TXT-DEF-034 — click and drag share typography but retain independent geometry modes', async () => {
    await runTextCreationCase(
      async (harness) => {
        await prepareIndependentTextCase(harness);

        const source = await harness.editor.node(TEXT_FIXTURE.bold30);
        await source.click();
        await harness.editor.waitForSelectedNames([TEXT_FIXTURE.bold30]);

        const click = await canvasScreenPoint(
          harness,
          TEXT_PROPERTIES_PROBE_SLOTS.geometryClick,
        );
        await harness.editor.selectTool('text');
        await harness.editor.clickCanvas(click);
        await harness.editor.text.waitForActive();
        await harness.editor.waitForPosition(
          TEXT_PROPERTIES_PROBE_SLOTS.geometryClick,
        );
        await expectTextProperties(harness, BOLD_30_TEXT_PROPERTIES);
        expect(
          await waitForNumericProperty(
            harness,
            'Width',
            (width) => width === 0,
            'sticky click-created text to start at zero width',
          ),
        ).toBe(0);
        expect(
          await waitForNumericProperty(
            harness,
            'Height',
            (height) => height === BOLD_30_TEXT_PROPERTIES.lineHeight.value,
            'sticky click-created text height to use captured line height',
          ),
        ).toBe(BOLD_30_TEXT_PROPERTIES.lineHeight.value);
        await harness.editor.text.type('Click');
        await waitForNumericProperty(
          harness,
          'Width',
          (width) => width > 0,
          'sticky click-created text width to grow with content',
        );

        await harness.app.keyboard.press('Escape');

        const dragFrom = await canvasScreenPoint(
          harness,
          TEXT_PROPERTIES_PROBE_SLOTS.geometryDragFrom,
        );
        const dragTo = await canvasScreenPoint(
          harness,
          TEXT_PROPERTIES_PROBE_SLOTS.geometryDragTo,
        );
        await harness.editor.selectTool('text');
        await harness.editor.dragCanvas(dragFrom, dragTo);
        await harness.editor.text.waitForActive();
        await harness.editor.waitForPosition(
          TEXT_PROPERTIES_PROBE_SLOTS.geometryDragFrom,
        );
        await expectTextProperties(harness, BOLD_30_TEXT_PROPERTIES);

        const expectedWidth =
          TEXT_PROPERTIES_PROBE_SLOTS.geometryDragTo.x -
          TEXT_PROPERTIES_PROBE_SLOTS.geometryDragFrom.x;
        const expectedHeight =
          TEXT_PROPERTIES_PROBE_SLOTS.geometryDragTo.y -
          TEXT_PROPERTIES_PROBE_SLOTS.geometryDragFrom.y;
        expect(
          await waitForNumericProperty(
            harness,
            'Width',
            (width) => width === expectedWidth,
            'drag-created text to keep the drawn width',
          ),
        ).toBe(expectedWidth);
        expect(
          await waitForNumericProperty(
            harness,
            'Height',
            (height) => height === expectedHeight,
            'drag-created text to keep the drawn height',
          ),
        ).toBe(expectedHeight);

        await harness.editor.text.type('Fixed');
        expect(
          await waitForNumericProperty(
            harness,
            'Width',
            (width) => width === expectedWidth,
            'fixed drag-created text width to survive typing',
          ),
        ).toBe(expectedWidth);
        expect(
          await waitForNumericProperty(
            harness,
            'Height',
            (height) => height === expectedHeight,
            'fixed drag-created text height to survive typing',
          ),
        ).toBe(expectedHeight);
      },
      { webViewport: { width: 1200, height: 800 } },
    );
  });
});
