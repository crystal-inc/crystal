import { expect } from '@wdio/globals';
import {
  TOKENS_FIXTURE,
  activateTokenThemes,
  applyToken,
  authorToken,
  authorTokenTheme,
  createTokenSet,
  moveTokenSet,
  prepareTokensScenario,
  readTokenBinding,
  runTokensCase,
  selectNode,
  setTokenSetStatus,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

describe('editor tokens — resolution', () => {
  it('TOK-RESOLVE-002 — set order and theme activation update an existing binding', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      for (const [set, color] of [
        ['Light', '#f5a623'],
        ['Dark', '#1b1f3b'],
      ] as const) {
        await createTokenSet(harness, set);
        await authorToken(harness, {
          type: 'color',
          path: 'color.surface',
          value: color,
        });
      }
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'color.surface');
      await waitForPropertyValue(harness, 'Fill 1 color', '#1b1f3b');
      await moveTokenSet(harness, 'Dark', 'earlier');
      await waitForPropertyValue(harness, 'Fill 1 color', '#f5a623');
      expect(await readTokenBinding(harness, 'Fill 1 color')).toBe(
        'color.surface',
      );
      await authorTokenTheme(harness, {
        group: 'Mode',
        name: 'Night',
        enables: ['Dark'],
      });
      await activateTokenThemes(harness, ['Night']);
      await waitForPropertyValue(harness, 'Fill 1 color', '#1b1f3b');
      await waitForTokenBinding(harness, 'Fill 1 color', 'color.surface');
      await setTokenSetStatus(harness, 'Light', 'enabled', {
        confirmThemes: true,
      });
      await waitForPropertyValue(harness, 'Fill 1 color', '#f5a623');
      await waitForTokenBinding(harness, 'Fill 1 color', 'color.surface');
    });
  });
});
