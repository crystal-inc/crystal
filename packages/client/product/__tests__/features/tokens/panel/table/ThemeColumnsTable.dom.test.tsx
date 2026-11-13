import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useTokenEditor } from '@/features/tokens/panel/editor/useTokenEditor';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { ThemeColumnsTable } from '@/features/tokens/panel/table/grid/ThemeColumnsTable';
import { renderWithDoc } from '../../../../_test-utils';
import { getTestToken, setTestToken } from '../../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
  doc.tokenStore.addSet({ id: 'light', name: 'light-colors', tokens: {} });
  doc.tokenStore.addSet({ id: 'dark', name: 'dark-colors', tokens: {} });
  setTestToken(doc.tokenStore, 'core', 'space.md', {
    name: 'space.md',
    type: 'spacing',
    value: { type: 'spacing', source: '16' },
  });
  setTestToken(doc.tokenStore, 'light', 'bg', {
    name: 'bg',
    type: 'color',
    value: { type: 'color', source: '#ffffffff' },
  });
  setTestToken(doc.tokenStore, 'light', 'only.light', {
    name: 'only.light',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestToken(doc.tokenStore, 'dark', 'bg', {
    name: 'bg',
    type: 'color',
    value: { type: 'color', source: '#000000ff' },
  });
  doc.tokenStore.addTokenTheme({
    id: 't-light',
    name: 'Light',
    groupId: 'mode',
    sets: [
      { setId: 'core', status: 'enabled' },
      { setId: 'light', status: 'enabled' },
    ],
  });
  doc.tokenStore.addTokenTheme({
    id: 't-dark',
    name: 'Dark',
    groupId: 'mode',
    sets: [
      { setId: 'core', status: 'enabled' },
      { setId: 'dark', status: 'enabled' },
    ],
  });
  doc.tokenStore.addTokenThemeGroup({
    id: 'mode',
    name: 'Mode',
    themeIds: ['t-light', 't-dark'],
  });
}

function Harness({ query = '' }: { query?: string }) {
  const editor = useTokenEditor();
  return (
    <>
      <ThemeColumnsTable groupId='mode' query={query} editor={editor} />
      {editor.target && (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          registerFlush={editor.registerFlush}
          onClose={() => void editor.close()}
        />
      )}
    </>
  );
}
const table = () =>
  within(screen.getByRole('table', { name: 'Tokens by Mode' }));

afterEach(cleanup);

describe('ThemeColumnsTable', () => {
  it('keeps a composite editor mounted when the same theme cell is pressed again', async () => {
    const { user } = await renderWithDoc(<Harness />, {
      setup(doc) {
        seed(doc);
        setTestToken(doc.tokenStore, 'light', 'type.body', {
          name: 'type.body',
          type: 'typography',
          value: {
            type: 'typography',
            parts: {
              fontFamily: 'Inter',
              fontSize: '16',
              fontWeight: '400',
              lineHeight: '24',
              letterSpacing: '0',
            },
          },
        });
      },
    });
    const cell = table().getByRole('button', {
      name: 'Light value of type.body',
    });
    await user.click(cell);
    const description = await screen.findByLabelText('Description');
    await user.type(description, 'pending');
    await user.click(cell);
    expect(screen.getByLabelText('Description')).toBe(description);
    expect(description).toHaveProperty('value', 'pending');
  });

  it('shows one column per Theme with the value under each', async () => {
    await renderWithDoc(<Harness />, { setup: seed });
    expect(
      table()
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Name', 'Light', 'Dark', 'Source sets']);
    expect(
      table().getByRole('button', {
        name: 'Light value of bg',
        description: /^#ffffff\s+Set: light-colors$/,
      }),
    ).toBeTruthy();
    expect(
      table().getByRole('button', {
        name: 'Dark value of bg',
        description: /^#000000\s+Set: dark-colors$/,
      }),
    ).toBeTruthy();
  });

  it('shows the actual shared value in both theme columns', async () => {
    await renderWithDoc(<Harness />, { setup: seed });
    expect(
      table().getByRole('button', { name: 'Dark value of space.md' })
        .textContent,
    ).toBe('16');
  });

  it('writes an edit to the Set supplying that Theme', async () => {
    const { user, doc } = await renderWithDoc(<Harness />, { setup: seed });
    await user.click(table().getByRole('button', { name: 'Dark value of bg' }));
    const field = screen.getByRole('textbox', { name: 'Dark value of bg' });
    await user.clear(field);
    await user.type(field, '#111111ff');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(getTestToken(doc.tokenStore, 'dark', 'bg')?.value).toEqual({
        type: 'color',
        source: '#111111ff',
      }),
    );
    expect(getTestToken(doc.tokenStore, 'light', 'bg')?.value).toEqual({
      type: 'color',
      source: '#ffffffff',
    });
    // The keyboard stays in the grid: focus returns to the cell it edited.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        table().getByRole('button', { name: 'Dark value of bg' }),
      ),
    );
  });

  it('moves Tab to the next Theme cell of the row', async () => {
    const { user } = await renderWithDoc(<Harness />, { setup: seed });
    await user.click(
      table().getByRole('button', { name: 'Light value of bg' }),
    );
    await user.keyboard('{Tab}');
    expect(
      await screen.findByRole('textbox', { name: 'Dark value of bg' }),
    ).toBeTruthy();
  });

  it('leaves a cell with no supplying Set read-only', async () => {
    const { user } = await renderWithDoc(<Harness />, { setup: seed });
    expect(
      table().queryByRole('button', { name: 'Dark value of only.light' }),
    ).toBeNull();
    await user.hover(table().getByText('—'));
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toBe('Not defined under Dark');
  });

  it('searches the path and every Theme column’s value', async () => {
    // A token row's first cell names its path; header rows have no cells.
    const rowNames = () =>
      table()
        .getAllByRole('row')
        .map((row) => row.querySelector('td span')?.textContent)
        .filter(Boolean);
    const { rerender } = await renderWithDoc(<Harness query='only' />, {
      setup: seed,
    });
    expect(rowNames()).toEqual(['only.light']);
    // `#000000ff` is bg's value under Dark only.
    rerender(<Harness query='#000000' />);
    await waitFor(() => expect(rowNames()).toEqual(['bg']));
    rerender(<Harness query='  #FF0000  ' />);
    await waitFor(() => expect(rowNames()).toEqual(['only.light']));
  });

  it('names the supplying Sets per row', async () => {
    await renderWithDoc(<Harness />, { setup: seed });
    const row = table()
      .getByRole('button', { name: 'Light value of bg' })
      .closest('tr')!;
    expect(within(row).getByText('light-colors / dark-colors')).toBeTruthy();
  });
});
