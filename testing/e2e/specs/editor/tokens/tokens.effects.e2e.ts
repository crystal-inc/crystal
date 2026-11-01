import { expect } from '@wdio/globals';
import {
  TOKENS_FIXTURE,
  applyToken,
  authorToken,
  chooseEffectTokenType,
  libraryTokenOfType,
  openTokenForm,
  prepareTokensLibrary,
  runTokensCase,
  saveTokenForm,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

describe('editor tokens — Effect', () => {
  it('TOK-EFFECT-001 — authors a shadow, binds its fields and changes it to blur', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
      await authorToken(harness, {
        type: 'effect',
        path: 'effect.card',
        value: {
          type: 'dropShadow',
          color: '#ff0000',
          x: '3',
          y: '5',
          radius: '12',
          spread: '2',
          opacity: '30%',
        },
      });
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      await applyToken(harness, 'effect.card');
      const item = harness.editor.appearance('effect').item(1);
      if (!(await item.hasControl('radius')))
        await (await item.control('details')).click();
      await item.waitForControl('radius');
      await waitForTokenBinding(harness, 'Effect 1 radius', 'effect.card');
      await waitForPropertyValue(harness, 'Effect 1 radius', '12');
      await waitForPropertyValue(harness, 'Effect 1 offset x', '3');
      await waitForPropertyValue(harness, 'Effect 1 color', '#ff0000');
      await waitForPropertyValue(harness, 'Effect 1 opacity', '30%');
      const opacity = libraryTokenOfType('opacity').path;
      await (
        await harness.editor.property(
          'Use token reference for Effect 1 opacity',
        )
      ).click();
      const picker = harness.editor.dialog('Token picker');
      await picker.waitForOpen();
      await (await picker.property(opacity)).click();
      await picker.waitForClosed();
      await waitForPropertyValue(harness, 'Effect 1 opacity', `{${opacity}}`);
      await waitForTokenBinding(harness, 'Effect 1 color', 'effect.card');
      const edit = await openTokenForm(harness, 'effect.card');
      await chooseEffectTokenType(edit, 'blur');
      await (await edit.group('Value').property('Blur')).typeValue('24');
      await saveTokenForm(edit);
      await waitForPropertyValue(harness, 'Effect 1 radius', '24');
      await waitForTokenBinding(harness, 'Effect 1 radius', 'effect.card');
      expect(await item.hasControl('offsetX')).toBe(false);
      expect(await item.hasControl('opacity')).toBe(false);
    });
  });
});
