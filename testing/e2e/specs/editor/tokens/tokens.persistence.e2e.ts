import {
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_SETS,
  applyTokenFromMenu,
  editTableCell,
  libraryNumberText,
  libraryTokenOfType,
  openTokensPanel,
  prepareTokensLibrary,
  runTokensCase,
  showTableSet,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
  withTokensTable,
} from './_tokensTestKit.ts';

const SIZING = libraryTokenOfType('sizing').path;

describe('editor tokens — persistence', () => {
  it('TOK-PERSIST-001 — a binding survives reload and still propagates', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyTokenFromMenu(harness, SIZING, ['Width']);
      await waitForTokenBinding(harness, 'Width', SIZING);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(SIZING));

      await harness.app.session.reloadCurrentSession();
      await harness.editor.setPanels('open');
      await openTokensPanel(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await waitForTokenBinding(harness, 'Width', SIZING);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(SIZING));

      await withTokensTable(harness, async () => {
        await showTableSet(harness, TOKENS_LIBRARY_SETS.core.name);
        await editTableCell(harness, `Value of ${SIZING}`, '112');
      });
      await waitForPropertyValue(harness, 'Width', '112');
      await waitForTokenBinding(harness, 'Width', SIZING);
    });
  });
});
