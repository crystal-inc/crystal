import { expect } from '@wdio/globals';
import {
  findUniqueByAccessibleName,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import { waitForSelectedLayerName } from '../../../harness/editor/layers.ts';

import {
  TOKENS_FIXTURE,
  UNBOUND,
  applyTokenFromMenu,
  libraryTokenOfType,
  openTokenForm,
  prepareTokensLibrary,
  readPropertyValue,
  readTokenBinding,
  runTokensCase,
  saveTokenForm,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

const OPACITY = libraryTokenOfType('opacity').path;

describe('editor tokens — component instance ownership', () => {
  it('TOK-INSTANCE-001 — an instance-descendant binding propagates only to its override', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
      const toolbar = await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Editor tools',
      );
      const crystal = await findUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Crystal',
        toolbar,
      );
      if ((await crystal.getAttribute('aria-expanded')) === 'true') {
        await harness.input.clickControl(crystal);
        await waitForAbsentByAccessibleName(
          harness.target,
          harness.automationProfile,
          'AI prompt',
        );
      }
      await selectNode(harness, [TOKENS_FIXTURE.instanceA]);
      await (
        await harness.editor.node(TOKENS_FIXTURE.instanceA)
      ).click({ at: { x: 0.5, y: 0.5 }, whileHolding: ['Alt'] });
      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        TOKENS_FIXTURE.componentLayer,
      );
      await (await harness.editor.property('Appearance')).click();
      await applyTokenFromMenu(harness, OPACITY, ['Opacity']);
      await waitForTokenBinding(harness, 'Opacity', OPACITY);
      await waitForPropertyValue(harness, 'Opacity', '50');

      const form = await openTokenForm(harness, OPACITY);
      await (await form.property('Value')).setValue('0.7');
      await saveTokenForm(form);
      await waitForPropertyValue(harness, 'Opacity', '70');

      await selectNode(harness, [
        TOKENS_FIXTURE.componentSet,
        TOKENS_FIXTURE.componentVariant,
        TOKENS_FIXTURE.componentLayer,
      ]);
      expect(await readPropertyValue(harness, 'Opacity')).toBe('100');
      expect(await readTokenBinding(harness, 'Opacity')).toBe(UNBOUND);

      await selectNode(harness, [TOKENS_FIXTURE.instanceB]);
      await (
        await harness.editor.node(TOKENS_FIXTURE.instanceB)
      ).click({ at: { x: 0.5, y: 0.5 }, whileHolding: ['Alt'] });
      await waitForSelectedLayerName(
        harness.target,
        harness.automationProfile,
        TOKENS_FIXTURE.componentLayer,
      );
      expect(await readPropertyValue(harness, 'Opacity')).toBe('100');
      expect(await readTokenBinding(harness, 'Opacity')).toBe(UNBOUND);
    });
  });
});
