import { expect } from '@wdio/globals';

import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../../../../harness/core/wait.ts';
import {
  glyphMaskDistance,
  glyphMaskFromPng,
} from '../../../../harness/editor/visual/glyphMask.ts';
import { loadFontOracle } from '../../../../harness/editor/visual/fontOracle.ts';
import {
  readFontFixtureRequestCounts,
  resetFontFixtureRequests,
} from '../../../../services/fontFixture/FontFixtureServer.ts';
import {
  TEXT_PROBE,
  canvasScreenPoint,
  runTextCreationCase,
} from './_textPropertiesTestKit.ts';

const MAX_TARGET_DISTANCE = 0.45;

describe('editor text font loading', () => {
  it('TXT-FONT-001 — cold-loads and paints the selected family as real glyphs', async () => {
    const oracle = await loadFontOracle();
    const controlDistance = glyphMaskDistance(oracle.target, oracle.inter);
    expect(controlDistance).toBeGreaterThan(MAX_TARGET_DISTANCE);

    await resetFontFixtureRequests();
    await runTextCreationCase(async (harness) => {
      await harness.app.session.reset();
      await harness.app.prepareScenario('empty');
      expect(await readFontFixtureRequestCounts()).toEqual({
        metadataRequests: 0,
        fontRequests: 0,
      });
      await harness.editor.setPanels('open');

      const click = await canvasScreenPoint(harness, TEXT_PROBE.click);
      await harness.editor.selectTool('text');
      await harness.editor.clickCanvas(click);
      await harness.editor.text.waitForActive();
      await harness.editor.text.type(oracle.probe);
      await harness.editor.text.selectAll();

      const size = await harness.editor.property('Size');
      await size.setNumber(96);
      await size.waitForValue('96');
      await harness.editor.text.waitForContent(oracle.probe);

      const family = await harness.editor.property('Font family');
      await family.chooseOption('Lobster', { filter: true });
      await family.waitForValue('Lobster');
      await harness.editor.text.waitForContent(oracle.probe);

      await waitUntilValue(
        async () => observedValue(await readFontFixtureRequestCounts()),
        ({ metadataRequests, fontRequests }) =>
          metadataRequests >= 1 && fontRequests >= 2,
        { description: 'the application to fetch the cold font fixture' },
      );
      await harness.editor.selectTool('rectangle');
      await harness.editor.text.waitForInactive();
      await harness.input.keyboard.press('Escape');
      await harness.input.keyboard.press('Escape');

      const comparison = await waitUntilValue(
        async () => {
          try {
            const actual = glyphMaskFromPng(
              await harness.editor.canvas.captureNodePng('Text 1', 4),
            );
            return observedValue({
              targetDistance: glyphMaskDistance(actual, oracle.target),
              interDistance: glyphMaskDistance(actual, oracle.inter),
            });
          } catch (error: unknown) {
            return retryableObservation(error);
          }
        },
        ({ targetDistance, interDistance }) =>
          targetDistance <= MAX_TARGET_DISTANCE &&
          targetDistance < interDistance,
        {
          description:
            'painted canvas glyphs to match Lobster rather than Inter fallback',
          timeout: 20_000,
        },
      );

      expect(comparison.targetDistance).toBeLessThan(comparison.interDistance);
    });
  });
});
