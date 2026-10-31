import { expect } from '@wdio/globals';
import {
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_SETS,
  applyToken,
  cancelTokenForm,
  createTokenSet,
  createTokenFromForm,
  openNewTokenForm,
  openTokenForm,
  prepareTokensScenario,
  readTokenChipLines,
  readTokenSetStatus,
  runTokensCase,
  saveTokenForm,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
  waitForTokenChipAbsent,
  waitForTokenFormAcceptsDraft,
} from './_tokensTestKit.ts';

describe('editor tokens — authoring', () => {
  it('TOK-AUTH-001 — validates, creates, applies and renames a used token', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await createTokenSet(harness, TOKENS_LIBRARY_SETS.core.name);
      expect(
        await readTokenSetStatus(harness, TOKENS_LIBRARY_SETS.core.name),
      ).toBe('enabled');

      const form = await openNewTokenForm(harness, 'dimension');
      await (await form.property('Name')).typeValue('space.card');
      await waitForTokenFormAcceptsDraft(form, false);
      await (await form.property('Value')).typeValue('77');
      await createTokenFromForm(form);
      expect(await readTokenChipLines(harness, 'space.card')).toContain(
        'Value: 77',
      );

      const duplicate = await openNewTokenForm(harness, 'dimension');
      await (await duplicate.property('Name')).typeValue('space.card');
      await (await duplicate.property('Value')).typeValue('12');
      await waitForTokenFormAcceptsDraft(duplicate, false);
      await (await duplicate.property('Name')).typeValue('space.free');
      await waitForTokenFormAcceptsDraft(duplicate, true);
      await cancelTokenForm(duplicate);
      await waitForTokenChipAbsent(harness, 'space.free');

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'space.card');
      await waitForTokenBinding(harness, 'Width', 'space.card');
      await waitForPropertyValue(harness, 'Width', '77');
      const edit = await openTokenForm(harness, 'space.card');
      await (await edit.property('Name')).typeValue('space.renamed');
      await saveTokenForm(edit);
      await waitForTokenBinding(harness, 'Width', 'space.renamed');
      await waitForPropertyValue(harness, 'Width', '77');
    });
  });
});
