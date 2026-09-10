import { browser, expect } from '@wdio/globals';

import {
  TEXT_FIXTURE,
  TEXT_PROBE,
  canvasScreenPoint,
  enterTextFixture,
  prepareIndependentTextCase,
  runTextCreationCase,
} from './_textPropertiesTestKit.ts';

async function visibleZoomLabel(): Promise<string> {
  const label = await browser
    .$('[aria-controls="zoom-panel"]')
    .getAttribute('aria-label');
  if (label === null) throw new Error('Zoom control has no accessible label');
  return label;
}

describe('editor text live editing', () => {
  it('captures the caret and selection after entering an existing text node', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.baseline);

      await harness.editor.text.placeCursor(2);
      await harness.editor.canvas.captureEvidence('text-live-editing-caret');
      const hasCaret = await browser.$('.crystal-caret').isDisplayed();

      await harness.editor.text.selectAll();
      await harness.editor.canvas.captureEvidence(
        'text-live-editing-selection',
      );
      const hasSelection = await browser
        .$('.crystal-text-selection')
        .isDisplayed();

      expect(hasCaret).toBe(true);
      expect(hasSelection).toBe(true);
    });
  });

  it('keeps editing active after choosing a font family and types with the new family', async () => {
    await runTextCreationCase(async (harness) => {
      await harness.app.session.reset();
      await harness.app.prepareScenario('empty');
      await harness.editor.setPanels('open');

      const click = await canvasScreenPoint(harness, TEXT_PROBE.click);
      await harness.editor.selectTool('text');
      await harness.editor.clickCanvas(click);
      await harness.editor.text.waitForActive();
      await harness.editor.text.type('Before');

      const family = await harness.editor.property('Font family');
      await family.chooseOption('Lobster', { filter: true });
      await family.waitForValue('Lobster');

      await harness.editor.text.waitForActive();
      await harness.editor.text.type('After');
      await harness.editor.text.waitForContent('BeforeAfter');
      await family.waitForValue('Lobster');
      await harness.editor.canvas.captureEvidence(
        'text-live-editing-after-font-family-typing',
      );
    });
  });

  it('zooms over selected text while the live editor is active', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);
      await enterTextFixture(harness, TEXT_FIXTURE.baseline);
      await harness.editor.text.selectAll();

      const before = await visibleZoomLabel();
      const node = await harness.editor.node(TEXT_FIXTURE.baseline);
      await node.wheel({ deltaY: -100, whileHolding: ['Meta'] });
      const after = await visibleZoomLabel();
      await harness.editor.text.waitForActive();
      const hasSelection = await browser
        .$('.crystal-text-selection')
        .isDisplayed();

      await harness.editor.canvas.captureEvidence(
        'text-live-editing-selection-after-zoom',
      );
      expect(after).not.toBe(before);
      expect(hasSelection).toBe(true);
    });
  });
});
