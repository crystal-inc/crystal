import { useRef, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { parseTokenId, type TokenType } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { useTokenEditor } from '@/features/tokens/panel/editor/useTokenEditor';
import {
  TokenTable,
  type NewRowRequest,
} from '@/features/tokens/panel/table/grid/TokenTable';
import { editsValueInline } from '@/features/tokens/panel/table/grid/TokenCellEditor';
import { renderWithDoc } from '../../../../_test-utils';
import { setTestToken } from '../../../../_tokenTestUtils';

const BRAND = parseTokenId('tok-brand');

function seed(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'base', name: 'Base', tokens: {} });
  doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
  setTestToken(doc.tokenStore, 'base', 'palette.blue', {
    name: 'palette.blue',
    type: 'color',
    value: { type: 'color', source: '#0000ffff' },
  });
  setTestToken(doc.tokenStore, 'core', 'brand.primary', {
    id: BRAND,
    name: 'brand.primary',
    type: 'color',
    value: { type: 'color', source: '#3b5bfdff' },
  });
  setTestToken(doc.tokenStore, 'core', 'ink', {
    name: 'ink',
    type: 'color',
    value: { type: 'color', source: '{palette.blue}' },
  });
  setTestToken(doc.tokenStore, 'core', 'space.10', {
    name: 'space.10',
    type: 'spacing',
    value: { type: 'spacing', source: '40' },
  });
  setTestToken(doc.tokenStore, 'core', 'space.2', {
    name: 'space.2',
    type: 'spacing',
    value: { type: 'spacing', source: '8' },
  });
  setTestToken(doc.tokenStore, 'core', 'type.body', {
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
  doc.tokenStore.setTokenSetStatus('base', 'reference-only');
}

function Harness({
  setId = 'core',
  query = '',
}: {
  setId?: string | null;
  query?: string;
}) {
  const editor = useTokenEditor();
  const next = useRef(0);
  const [newRow, setNewRow] = useState<NewRowRequest | null>(null);
  return (
    <>
      <TokenTable
        setId={setId}
        query={query}
        editor={editor}
        newRow={newRow}
        onAddRow={(type: TokenType | null, anchor, trigger) => {
          if (type !== null && !editsValueInline({ type })) {
            void editor.openCreate({ type, prefix: null, anchor, trigger });
            return;
          }
          next.current += 1;
          setNewRow({ key: next.current, type });
        }}
        onRowDone={() => setNewRow(null)}
      />
      <button
        type='button'
        onClick={() => {
          next.current += 1;
          setNewRow({ key: next.current, type: null });
        }}
      >
        Start untyped row
      </button>
      {editor.target ? (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          onClose={() => void editor.close()}
          registerFlush={editor.registerFlush}
        />
      ) : null}
    </>
  );
}

const table = () =>
  within(screen.getByRole('table', { name: 'Tokens in Core' }));

afterEach(cleanup);

describe('TokenTable', () => {
  it('lists real resolved rows and returns focus after a value commit and a description cancel', async () => {
    const { user, doc, rerender } = await renderWithDoc(<Harness query='space' />, { setup: seed });
    expect(table().queryByRole('button', { name: 'Name of ink' })).toBeNull();
    expect(table().getByRole('button', { name: 'Name of space.2' })).toBeTruthy();
    rerender(<Harness />);
    const names = table()
      .getAllByRole('button', { name: /^Name of / })
      .map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual([
      'Name of ink',
      'Name of brand.primary',
      'Name of space.2',
      'Name of space.10',
      'Name of type.body',
    ]);
    // `<th scope='rowgroup'>` path headings are row headers.
    expect(table().getByRole('rowheader', { name: 'brand' })).toBeTruthy();
    // A reference resolves through the reference-only Set.
    expect(
      table().getByRole('button', {
        name: 'Value of ink',
        description: 'Resolved: #0000ff',
      }),
    ).toBeTruthy();

    await user.click(
      table().getByRole('button', { name: 'Value of brand.primary' }),
    );
    const field = screen.getByRole('textbox', {
      name: 'Value of brand.primary',
    });
    await user.clear(field);
    await user.type(field, '#00ff00ff');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(doc.tokenStore.getToken(BRAND)?.value).toEqual({
        type: 'color',
        source: '#00ff00ff',
      }),
    );
    expect(
      screen.queryByRole('textbox', { name: 'Value of brand.primary' }),
    ).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        table().getByRole('button', { name: 'Value of brand.primary' }),
      ),
    );
    await user.click(
      table().getByRole('button', { name: 'Description of ink' }),
    );
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        table().getByRole('button', { name: 'Description of ink' }),
      ),
    );
  });

  it('editing visible RGB in the table preserves token alpha for consumers', async () => {
    const { user, doc } = await renderWithDoc(<Harness />, {
      setup: (workspace) => {
        seed(workspace);
        workspace.tokenStore.setTokenSetStatus('core', 'enabled');
        setTestToken(workspace.tokenStore, 'core', 'brand.primary', {
          id: BRAND,
          name: 'brand.primary',
          type: 'color',
          value: { type: 'color', source: '#11223380' },
        });
      },
    });
    await user.click(
      table().getByRole('button', { name: 'Value of brand.primary' }),
    );
    const field = screen.getByRole('textbox', {
      name: 'Value of brand.primary',
    });
    expect(field).toHaveProperty('value', '#112233');
    await user.clear(field);
    await user.type(field, '#445566');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(doc.tokenStore.getToken(BRAND)?.value).toEqual({
        type: 'color',
        source: '#44556680',
      }),
    );
    expect(doc.tokenStore.resolve('brand.primary')).toMatchObject({
      kind: 'Resolved',
      value: { r: 68 / 255, g: 85 / 255, b: 102 / 255, a: 128 / 255 },
    });
    expect(
      table().getByRole('button', { name: 'Value of brand.primary' })
        .textContent,
    ).toBe('#445566');
  });

  it('renames in the Name cell and Tab lands in the same token’s Value cell', async () => {
    const { user, doc } = await renderWithDoc(<Harness />, { setup: seed });
    await user.click(
      table().getByRole('button', { name: 'Name of brand.primary' }),
    );
    const name = screen.getByRole('textbox', { name: 'Name of brand.primary' });
    await user.clear(name);
    await user.type(name, 'accent');
    await user.keyboard('{Tab}');

    const value = await screen.findByRole('textbox', {
      name: 'Value of accent',
    });
    expect(document.activeElement).toBe(value);
    expect((value as HTMLInputElement).value).toBe('#3b5bfd');
    expect(doc.tokenStore.getTokenLocation(BRAND)).toMatchObject({
      kind: 'Found',
      location: { path: 'accent' },
    });
  });

  it('Tab skips the Resolved column and wraps to the next row', async () => {
    const { user, doc } = await renderWithDoc(<Harness />, { setup: seed });
    await user.click(table().getByRole('button', { name: 'Value of ink' }));
    await user.keyboard('{Tab}');
    expect(
      await screen.findByRole('textbox', { name: 'Description of ink' }),
    ).toBeTruthy();
    await user.keyboard('{Tab}');
    expect(
      await screen.findByRole('textbox', { name: 'Name of brand.primary' }),
    ).toBeTruthy();

    await user.keyboard('{Escape}');
    act(() => {
      setTestToken(doc.tokenStore, 'core', 'heading.case', {
        name: 'heading.case',
        type: 'textCase',
        value: { type: 'textCase', source: 'none' },
      });
    });
    await user.click(table().getByRole('button', { name: 'Value of heading.case' }));
    const trigger = screen.getByRole('combobox', { name: 'Value of heading.case' });
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.keyboard('{Tab}');
    const description = await screen.findByRole('textbox', {
      name: 'Description of heading.case',
    });
    await waitFor(() => expect(document.activeElement).toBe(description));
  });

  it('opens the anchored editor for a composite value', async () => {
    const { user } = await renderWithDoc(<Harness />, { setup: seed });
    await user.click(
      table().getByRole('button', { name: 'Value of type.body' }),
    );
    expect(
      await screen.findByRole('dialog', { name: 'Edit Token' }),
    ).toBeTruthy();
    const description = screen.getByLabelText('Description');
    await user.type(description, 'pending description');
    await user.click(
      table().getByRole('button', { name: 'Value of type.body' }),
    );
    expect(screen.getByLabelText('Description')).toBe(description);
    expect(description).toHaveProperty('value', 'pending description');
  });

  it('cancels a typed row, then creates a different token in the table’s Set', async () => {
    const { user, doc } = await renderWithDoc(<Harness />, { setup: seed });
    const before = doc.tokenStore.getSet('core')?.tokens.size;
    await user.click(table().getByRole('button', { name: 'Add Color token' }));
    await user.type(
      screen.getByRole('textbox', { name: 'New token name' }),
      'brand.gone',
    );
    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('textbox', { name: 'New token name' }),
    ).toBeNull();
    expect(doc.tokenStore.getSet('core')?.tokens.size).toBe(before);

    await user.click(table().getByRole('button', { name: 'Add Color token' }));
    await user.type(
      screen.getByRole('textbox', { name: 'New token name' }),
      'brand.new',
    );
    await user.type(
      screen.getByRole('textbox', { name: 'New token value' }),
      '#00ff00ff',
    );
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(doc.tokenStore.getTokenAtPath('core', 'brand.new').kind).toBe(
        'Found',
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: 'New token name' }),
      ).toBeNull(),
    );
  });

  it('chooses a new row’s type by keyboard and pointer and keeps Escape scoped to the open control', async () => {
    const { user } = await renderWithDoc(<Harness />, { setup: seed });
    await user.click(screen.getByRole('button', { name: 'Start untyped row' }));
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'New token name' }),
    );
    await user.tab();
    const trigger = screen.getByRole('combobox', { name: 'New token type' });
    expect(document.activeElement).toBe(trigger);
    await user.keyboard('{Enter}');
    const openedList = await screen.findByRole('listbox');
    await user.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(openedList.contains(document.activeElement)).toBe(true),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
    expect(screen.getByRole('textbox', { name: 'New token name' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'New token value' })).toBeNull();

    await user.keyboard('{Enter}');
    await screen.findByRole('listbox');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(
        screen.queryByRole('combobox', { name: 'New token type' }),
      ).toBeNull(),
    );

    // Starting another row uses a new request and resets the type chooser.
    await user.click(screen.getByRole('button', { name: 'Start untyped row' }));
    expect(
      screen.queryByRole('textbox', { name: 'New token value' }),
    ).toBeNull();
    await user.click(screen.getByRole('combobox', { name: 'New token type' }));
    await user.click(await screen.findByRole('option', { name: 'Spacing' }));
    expect(
      await screen.findByRole('textbox', { name: 'New token value' }),
    ).toBeTruthy();
  });

  it('says so when the Set is empty', async () => {
    await renderWithDoc(<Harness setId='empty' />, {
      setup: (doc) => {
        doc.tokenStore.addSet({ id: 'empty', name: 'Empty', tokens: {} });
      },
    });
    expect(screen.getByText('This set is empty')).toBeTruthy();
  });
});
