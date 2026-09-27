import { expect } from '@wdio/globals';

import type { Harness } from '../../../../harness/index.ts';
import { waitForAbsentByAccessibleName } from '../../../../harness/core/accessibility/element.ts';
import { waitForSelectedLayerName } from '../../../../harness/editor/layers.ts';
import {
  OVERRIDE_COLLECTIONS,
  expectFills,
  resetSelectedInstanceTargets,
  runInstancePropertyOverrideCase,
  selectHistorySentinel,
  selectInstance,
  selectInstanceLayer,
  setFillItem,
  waitForSelectedInstanceOptions,
} from './_instancePropertyOverridesTestKit.ts';

const CONTENT_POINT = { x: 0.85, y: 0.85 } as const;
const CAPTION_POINT = { x: 0.25, y: 0.2 } as const;

async function expectInstanceOptionsAbsent(harness: Harness): Promise<void> {
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Instance options',
  );
}

async function expectPropertyEnabled(
  harness: Harness,
  name: string,
  enabled: boolean,
): Promise<void> {
  expect({
    name,
    enabled: await (await harness.editor.property(name)).enabled(),
  }).toEqual({ name, enabled });
}

describe('editor component instances — descendant editing', () => {
  it('CMP-EDIT-001 — instance descendants keep allowed overrides across variants and reset by exact subtree', async () => {
    await runInstancePropertyOverrideCase(async (harness) => {
      await selectHistorySentinel(harness);
      await expectInstanceOptionsAbsent(harness);

      await harness.editor.selectLayerPath([
        'Main Component',
        'Default',
        'Content',
      ]);
      await harness.editor.waitForSelectedNames(['Content']);
      await expectInstanceOptionsAbsent(harness);
      await harness.editor.canvas.captureEvidence(
        'cmp-edit-001-component-source',
      );

      await selectInstance(harness, 'Instance A');
      await waitForSelectedInstanceOptions(harness);
      await selectInstanceLayer(
        harness,
        'Instance A',
        'Content',
        CONTENT_POINT,
      );
      await waitForSelectedInstanceOptions(harness);
      await harness.editor.canvas.captureEvidence(
        'cmp-edit-001-descendant-selection',
      );

      // What the SOURCE owns stays the source's: where a descendant sits, how
      // big it is, which way its layout runs, and how that layout distributes.
      for (const property of [
        'X',
        'Y',
        'Width',
        'Height',
        'Rotation',
        'Flip horizontal',
        'Horizontal layout',
        'Gap mode',
        'Spacing',
      ]) {
        await expectPropertyEnabled(harness, property, false);
      }
      // The spacing scalars belong to the OCCURRENCE, at any depth inside it —
      // the same pair Figma leaves editable on an instance. They are values in
      // a layout the source already decided, so overriding one cannot change
      // the structure the source owns.
      for (const property of [
        'Gap',
        'Padding left and right',
        'Padding top and bottom',
      ]) {
        await expectPropertyEnabled(harness, property, true);
      }
      await expectPropertyEnabled(harness, 'Clip content', true);

      await harness.editor.renameSelectedLayer('Pinned Content');
      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        'Pinned Content',
      );
      await harness.editor.canvas.captureEvidence(
        'cmp-edit-001-descendant-name-override',
      );

      await selectInstance(harness, 'Instance A');
      await (await harness.editor.property('Density')).chooseOption('Compact');
      await (await harness.editor.property('Width')).waitForValue('180');
      await (await harness.editor.property('Height')).waitForValue('100');
      await harness.editor.canvas.captureEvidence(
        'cmp-edit-001-variant-switch',
      );

      await selectInstanceLayer(
        harness,
        'Instance A',
        'Pinned Content',
        CONTENT_POINT,
      );
      await resetSelectedInstanceTargets(harness, { specific: 'Name' });
      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        'Compact Content',
      );
      await harness.editor.canvas.captureEvidence(
        'cmp-edit-001-specific-reset',
      );

      await harness.editor.renameSelectedLayer('Pinned Compact Content');
      await selectInstanceLayer(
        harness,
        'Instance A',
        'Compact Caption',
        CAPTION_POINT,
      );
      await harness.editor.renameSelectedLayer('Pinned Compact Caption');

      await selectInstanceLayer(
        harness,
        'Instance A',
        'Pinned Compact Content',
        CONTENT_POINT,
      );
      await resetSelectedInstanceTargets(harness, { scope: 'layer' });
      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        'Compact Content',
      );
      await harness.editor.canvas.captureEvidence('cmp-edit-001-subtree-reset');
      await selectInstanceLayer(
        harness,
        'Instance A',
        'Compact Caption',
        CAPTION_POINT,
      );

      await selectInstance(harness, 'Instance A');
      await setFillItem(harness, 1, { color: '#0000ff' });
      await selectInstanceLayer(
        harness,
        'Instance A',
        'Compact Caption',
        CAPTION_POINT,
      );
      await harness.editor.renameSelectedLayer('Pinned Compact Caption');

      await selectInstance(harness, 'Instance A');
      await resetSelectedInstanceTargets(harness);
      await expectFills(harness, OVERRIDE_COLLECTIONS.baseFills);
      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        'Main Component',
      );
      // A complete reset also clears the fixture's explicit root-name
      // override. Give this instance a new semantic name before the remaining
      // source-propagation assertions need to address it again.
      await harness.editor.renameSelectedLayer('Instance A');
      await harness.editor.canvas.captureEvidence('cmp-edit-001-root-reset');
      await selectInstanceLayer(
        harness,
        'Instance A',
        'Compact Caption',
        CAPTION_POINT,
      );

      await harness.editor.selectLayerPath([
        'Main Component',
        'Compact',
        'Compact Content',
        'Compact Caption',
      ]);
      await harness.editor.waitForSelectedNames(['Compact Caption']);
      await harness.editor.renameSelectedLayer('Updated Compact Caption');

      await selectInstanceLayer(
        harness,
        'Instance A',
        'Updated Compact Caption',
        CAPTION_POINT,
      );
    });
  });
});
