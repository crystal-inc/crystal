import {
  TOKENS_FIXTURE,
  UNBOUND,
  applyToken,
  bindTokenFromInspector,
  createTokenFromField,
  detachTokenFromInspector,
  libraryNumberText,
  librarySwatch,
  libraryTokenOfType,
  prepareTokensLibrary,
  readPropertyValue,
  runTokensCase,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

describe('editor tokens — binding lifecycle', () => {
  it('TOK-INSP-001 — binds, undoes, detaches and creates from a property; applies color to a selection', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const sizing = libraryTokenOfType('sizing').path;
      const originalWidth = await readPropertyValue(harness, 'Width');
      await bindTokenFromInspector(harness, 'Width', sizing);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(sizing));
      await harness.input.keyboard.press('Meta+z');
      await waitForTokenBinding(harness, 'Width', UNBOUND);
      await waitForPropertyValue(harness, 'Width', originalWidth);
      await harness.input.keyboard.press('Meta+Shift+z');
      await waitForTokenBinding(harness, 'Width', sizing);
      await detachTokenFromInspector(harness, 'Width');
      await waitForTokenBinding(harness, 'Width', UNBOUND);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(sizing));
      await createTokenFromField(harness, 'Width', 'inspector.width');
      await waitForTokenBinding(harness, 'Width', 'inspector.width');
      await waitForPropertyValue(harness, 'Width', libraryNumberText(sizing));

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await (
        await harness.editor.node(TOKENS_FIXTURE.shadowed)
      ).click({ whileHolding: ['Shift'] });
      await harness.editor.waitForSelectedNames([
        TOKENS_FIXTURE.rectangle,
        TOKENS_FIXTURE.shadowed,
      ]);
      const color = libraryTokenOfType('color').path;
      await applyToken(harness, color);
      for (const name of [TOKENS_FIXTURE.rectangle, TOKENS_FIXTURE.shadowed]) {
        await selectNode(harness, [name]);
        await waitForTokenBinding(harness, 'Fill 1 color', color);
        await waitForPropertyValue(
          harness,
          'Fill 1 color',
          librarySwatch(color),
        );
        await waitForTokenBinding(harness, 'Fill 1 opacity', UNBOUND);
      }
    });
  });
});
