import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { parseTokenId, type MaterializedToken } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { TokenLiveEditSession } from '@/features/editor/core/workspace/projections/TokenLiveEditProjection';
import { useTokenById } from '@/features/editor/core/tokens';
import type { CellDirection } from '@/features/tokens/panel/table/domain/tableNavigation';
import {
  TokenCellEditor,
  type EditableCellColumn,
} from '@/features/tokens/panel/table/grid/TokenCellEditor';
import { renderWithDoc } from '../../../../_test-utils';
import { setTestToken } from '../../../../_tokenTestUtils';

const BRAND = parseTokenId('tok-brand');
const CASE = parseTokenId('tok-case');
const LABEL: Record<EditableCellColumn, string> = {
  name: 'Name',
  value: 'Value',
  description: 'Description',
};

function seed(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
  setTestToken(doc.tokenStore, 'core', 'brand.primary', {
    id: BRAND,
    name: 'brand.primary',
    type: 'color',
    value: { type: 'color', source: '#3b5bfdff' },
  });
  setTestToken(doc.tokenStore, 'core', 'ink', {
    name: 'ink',
    type: 'color',
    value: { type: 'color', source: '#111111ff' },
  });
  setTestToken(doc.tokenStore, 'core', 'heading.case', {
    id: CASE,
    name: 'heading.case',
    type: 'textCase',
    value: { type: 'textCase', source: 'none' },
  });
}

function Harness(props: {
  column: EditableCellColumn;
  onDone: (move: CellDirection | null) => void;
  tokenId?: typeof BRAND;
}) {
  const lookup = useTokenById(props.tokenId ?? BRAND);
  return (
    <>
      {lookup.kind === 'Found' ? (
        <TokenCellEditor
          token={lookup.token as MaterializedToken}
          setId='core'
          column={props.column}
          label={`${LABEL[props.column]} of ${lookup.location.path}`}
          onDone={props.onDone}
        />
      ) : null}
      <button type='button'>Outside</button>
    </>
  );
}

function render(column: EditableCellColumn, onDone = vi.fn(), tokenId = BRAND) {
  return renderWithDoc(
    <Harness column={column} onDone={onDone} tokenId={tokenId} />,
    {
      setup: seed,
    },
  ).then((result) => ({
    ...result,
    onDone,
  }));
}
const source = (doc: WorkspaceDoc) => doc.tokenStore.getToken(BRAND)?.value;
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('TokenCellEditor', () => {
  it('Enter commits a value as one undo step', async () => {
    const { user, doc, onDone } = await render('value');
    const undoBefore = doc.undo.undoStackLength;
    const field = screen.getByRole('textbox', {
      name: 'Value of brand.primary',
    });
    expect(document.activeElement).toBe(field);
    await user.clear(field);
    await user.type(field, '#00ff00ff');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(source(doc)).toEqual({ type: 'color', source: '#00ff00ff' }),
    );
    expect(onDone).toHaveBeenCalledExactlyOnceWith(null);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
  });

  it('Tab commits and moves forward; Shift+Tab moves backward', async () => {
    const { user, doc, onDone } = await render('description');
    await user.type(
      screen.getByRole('textbox', { name: 'Description of brand.primary' }),
      'Actions',
    );
    await user.keyboard('{Tab}');
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledExactlyOnceWith('forward'),
    );
    expect(doc.tokenStore.getToken(BRAND)?.description).toBe('Actions');

    cleanup();
    const second = await render('description');
    await second.user.type(
      screen.getByRole('textbox', { name: 'Description of brand.primary' }),
      'x',
    );
    await second.user.keyboard('{Shift>}{Tab}{/Shift}');
    await waitFor(() =>
      expect(second.onDone).toHaveBeenCalledExactlyOnceWith('backward'),
    );
  });

  it('Escape cancels: the preview is dropped and nothing is written', async () => {
    const { user, doc, onDone } = await render('value');
    const undoBefore = doc.undo.undoStackLength;
    const field = screen.getByRole('textbox', {
      name: 'Value of brand.primary',
    });
    await user.clear(field);
    await user.type(field, '#00ff00ff');
    await user.keyboard('{Escape}');
    expect(onDone).toHaveBeenCalledExactlyOnceWith(null);
    await settle();
    expect(source(doc)).toEqual({ type: 'color', source: '#3b5bfdff' });
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('Escape closes suggestions first, then cancels without writing', async () => {
    const { user, doc, onDone } = await render('value');
    const undoBefore = doc.undo.undoStackLength;
    const field = screen.getByRole('textbox', {
      name: 'Value of brand.primary',
    });
    await user.clear(field);
    await user.type(field, '{{');
    expect(await screen.findByRole('button', { name: /^ink/ })).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: /^ink/ })).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);

    await user.keyboard('{Escape}');
    expect(onDone).toHaveBeenCalledExactlyOnceWith(null);
    await settle();
    expect(source(doc)).toEqual({ type: 'color', source: '#3b5bfdff' });
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('an invalid value stays open on Enter and says why', async () => {
    const { user, doc, onDone } = await render('value');
    const field = screen.getByRole('textbox', {
      name: 'Value of brand.primary',
    });
    await user.clear(field);
    await user.keyboard('{Enter}');
    const error = await screen.findByText(/cannot be empty/);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toBe(error.textContent);
    expect(onDone).not.toHaveBeenCalled();
    expect(source(doc)).toEqual({ type: 'color', source: '#3b5bfdff' });
  });

  it('blur commits a valid edit', async () => {
    const { user, doc, onDone } = await render('description');
    await user.type(
      screen.getByRole('textbox', { name: 'Description of brand.primary' }),
      'Actions',
    );
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    await waitFor(() =>
      expect(doc.tokenStore.getToken(BRAND)?.description).toBe('Actions'),
    );
    expect(onDone).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('blur drops an invalid edit — a name another token holds', async () => {
    const { user, doc, onDone } = await render('name');
    const field = screen.getByRole('textbox', {
      name: 'Name of brand.primary',
    });
    await user.clear(field);
    await user.type(field, 'ink');
    expect(screen.getByRole('textbox', { name: 'Name of brand.primary', description: 'A token with this name already exists in this set' })).toBe(field);
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(onDone).toHaveBeenCalledExactlyOnceWith(null);
    await settle();
    expect(doc.tokenStore.getTokenLocation(BRAND)).toMatchObject({
      kind: 'Found',
      location: { path: 'brand.primary' },
    });
  });

  describe('a select-authored value', () => {
    const caseSource = (doc: WorkspaceDoc) =>
      doc.tokenStore.getToken(CASE)?.value;

    it('describes a refused save on its select trigger while retaining the original token', async () => {
      const { user, doc, onDone } = await render('value', vi.fn(), CASE);
      vi.spyOn(TokenLiveEditSession.prototype, 'commit').mockRejectedValueOnce(new Error('storage unavailable'));
      await user.keyboard('{Enter}');
      await screen.findByRole('listbox');
      await user.keyboard('{ArrowDown}{Enter}');
      const error = await screen.findByRole('alert');
      const field = screen.getByRole('combobox', { name: 'Value of heading.case', description: error.textContent ?? '' });
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(caseSource(doc)).toEqual({ type: 'textCase', source: 'none' });
      expect(onDone).not.toHaveBeenCalled();
    });

    it('opens by keyboard and commits the picked option as one undo step', async () => {
      const { user, doc, onDone } = await render('value', vi.fn(), CASE);
      const undoBefore = doc.undo.undoStackLength;
      const trigger = screen.getByRole('combobox', {
        name: 'Value of heading.case',
      });
      expect(document.activeElement).toBe(trigger);

      await user.keyboard('{Enter}');
      await screen.findByRole('listbox');
      expect(onDone).not.toHaveBeenCalled();
      await user.keyboard('{ArrowDown}');
      await user.keyboard('{Enter}');

      await waitFor(() =>
        expect(caseSource(doc)).toEqual({ type: 'textCase', source: 'upper' }),
      );
      expect(onDone).toHaveBeenCalledExactlyOnceWith(null);
      expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
    });

    it('Escape in the open list closes only the list; on the trigger it cancels', async () => {
      const { user, doc, onDone } = await render('value', vi.fn(), CASE);
      const undoBefore = doc.undo.undoStackLength;
      await user.keyboard('{Enter}');
      await screen.findByRole('listbox');

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(onDone).not.toHaveBeenCalled();

      screen.getByRole('combobox', { name: 'Value of heading.case' }).focus();
      await user.keyboard('{Escape}');
      expect(onDone).toHaveBeenCalledExactlyOnceWith(null);
      await settle();
      expect(caseSource(doc)).toEqual({ type: 'textCase', source: 'none' });
      expect(doc.undo.undoStackLength).toBe(undoBefore);
    });

    it('Tab on the closed trigger commits and moves', async () => {
      const { user, onDone } = await render('value', vi.fn(), CASE);
      await user.keyboard('{Tab}');
      await waitFor(() =>
        expect(onDone).toHaveBeenCalledExactlyOnceWith('forward'),
      );
    });
  });
});
