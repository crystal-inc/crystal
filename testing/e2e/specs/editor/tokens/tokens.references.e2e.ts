import {
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_CASES,
  applyToken,
  libraryNumberText,
  librarySwatch,
  prepareTokensLibrary,
  rectangleComposite,
  runTokensCase,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
  waitForTokenChipAbsent,
} from './_tokensTestKit.ts';

describe('editor tokens — references and expressions', () => {
  it('TOK-RESOLVE-001 — resolves references and arithmetic from reference-only sets', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
      await waitForTokenChipAbsent(
        harness,
        TOKENS_LIBRARY_CASES.referenceOnlyBase,
      );
      await waitForTokenChipAbsent(harness, TOKENS_LIBRARY_CASES.disabledColor);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, TOKENS_LIBRARY_CASES.reference);
      await waitForTokenBinding(
        harness,
        'Fill 1 color',
        TOKENS_LIBRARY_CASES.reference,
      );
      await waitForPropertyValue(
        harness,
        'Fill 1 color',
        librarySwatch(TOKENS_LIBRARY_CASES.reference),
      );
      await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(librarySwatch(TOKENS_LIBRARY_CASES.reference)),
        { tolerance: 8 },
      );
      await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
      await applyToken(harness, TOKENS_LIBRARY_CASES.arithmetic);
      await waitForTokenBinding(
        harness,
        'Gap',
        TOKENS_LIBRARY_CASES.arithmetic,
      );
      await waitForPropertyValue(
        harness,
        'Gap',
        libraryNumberText(TOKENS_LIBRARY_CASES.arithmetic),
      );
    });
  });
});
