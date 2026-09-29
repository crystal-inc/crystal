import { expect } from '@wdio/globals';

import {
  TOKENS_LIBRARY_SETS,
  activateTokenThemes,
  authorToken,
  authorTokenTheme,
  chooseTableColumns,
  createTokenSet,
  editTableCell,
  prepareTokensLibrary,
  prepareTokensScenario,
  readTableCell,
  readTokenChipLines,
  readTokenSetStatus,
  readTokenThemeActive,
  runTokensCase,
  setTokenSetStatus,
  showTableSet,
  showTokenSet,
  waitForTableCellTitle,
  withTokensTable,
} from './_tokensTestKit.ts';

/**
 * The Tokens Table (spec §6): the same document as the List, authored like a
 * spreadsheet. Each case reads its result back where a designer would — the
 * cell's resolved value, and the List's pill for the same path.
 */
describe('editor tokens — table', () => {
  it('TOK-TABLE-001 — editing a value cell writes the Token and its resolved value follows', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
      await withTokensTable(harness, async () => {
        await showTableSet(harness, TOKENS_LIBRARY_SETS.core.name);
        await editTableCell(harness, 'Value of color.primary.500', '#00ff00');
        await waitForTableCellTitle(
          harness,
          'Value of color.primary.500',
          /^Resolved: #00ff00ff$/i,
        );
      });
      expect(await readTokenChipLines(harness, 'color.primary.500')).toContain(
        'Value: #00ff00',
      );
    });
  });

  it('TOK-TABLE-002 — a Theme column shows the value under that Theme and writes to the Set supplying it', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await createTokenSet(harness, 'Light colors');
      await authorToken(harness, {
        type: 'color',
        path: 'color.bg',
        value: '#FFFFFF',
      });
      await createTokenSet(harness, 'Dark colors');
      await authorToken(harness, {
        type: 'color',
        path: 'color.bg',
        value: '#000000',
      });
      await authorTokenTheme(harness, {
        group: 'Mode',
        name: 'Light',
        enables: ['Light colors'],
      });
      await authorTokenTheme(harness, {
        group: 'Mode',
        name: 'Dark',
        enables: ['Dark colors'],
      });

      await withTokensTable(harness, async () => {
        await chooseTableColumns(harness, 'Columns: Mode');
        expect(
          (await readTableCell(harness, 'Light value of color.bg')).title,
        ).toMatch(/^#ffffffff\n/i);
        expect(
          (await readTableCell(harness, 'Dark value of color.bg')).title,
        ).toMatch(/^#000000ff\n/i);

        await editTableCell(harness, 'Dark value of color.bg', '#111111');
        await waitForTableCellTitle(
          harness,
          'Dark value of color.bg',
          /^#111111ff\nSet: Dark colors$/i,
        );
        expect(
          (await readTableCell(harness, 'Light value of color.bg')).title,
        ).toMatch(/^#ffffffff\n/i);
        await chooseTableColumns(harness, 'Columns: Value');
      });

      await showTokenSet(harness, 'Dark colors');
      expect(await readTokenChipLines(harness, 'color.bg')).toContain(
        'Value: #111111',
      );
      await showTokenSet(harness, 'Light colors');
      expect(await readTokenChipLines(harness, 'color.bg')).not.toContain(
        'Value: #111111',
      );
    });
  });

  it('TOK-TABLE-003 — changing a Set’s status by hand while a Theme is active asks first, then turns the Theme off', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await createTokenSet(harness, 'Brand');
      await authorToken(harness, {
        type: 'color',
        path: 'color.brand',
        value: '#3B5BFD',
      });
      await authorTokenTheme(harness, {
        group: 'Mode',
        name: 'Full',
        enables: ['Brand'],
      });
      await activateTokenThemes(harness, ['Full']);

      await setTokenSetStatus(harness, 'Brand', 'reference-only', {
        confirmThemes: true,
      });

      expect(await readTokenSetStatus(harness, 'Brand')).toBe('reference-only');
      expect(await readTokenThemeActive(harness, 'Full')).toBe(false);
    });
  });
});
