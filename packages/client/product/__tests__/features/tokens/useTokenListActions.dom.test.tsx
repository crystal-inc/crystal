/**
 * Integration test for the shared `useTokenListActions` hook — drives it
 * through a tiny harness that exposes each handler as a button, then asserts
 * the resulting state in the WorkspaceDoc's token store (delete asks for
 * confirmation before removing, rename calls through, create-state toggles).
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, driven the way the
 * manager would, asserting on store state rather than callback spies.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import * as Y from 'yjs';
import { screen, cleanup, waitFor } from '@testing-library/react';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { parseTokenId, type Token } from '@repo/engine/tokens';
import { WorkspaceActionRunner, type WorkspaceDoc } from '@repo/workspace';
import { useTokenListActions } from '@/features/tokens/shared/hooks';
import { useTokenActions } from '@/features/editor/core/tokens';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, getTestToken, setTestToken } from '../../_tokenTestUtils';

const SET_ID = 'palette';
const BRAND_ID = parseTokenId('var-list-brand');

function seedSet(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: SET_ID,
    name: 'Palette',
    tokens: {
      'color.brand': {
        id: BRAND_ID,
        name: 'color.brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      } satisfies Token,
      'color.cta': {
        name: 'color.cta',
        type: 'color',
        value: { type: 'color', source: '#00ff00ff' },
      } satisfies Token,
    },
  });
}

function Harness({ activeSetId }: { activeSetId: string | null }) {
  const {
    editingPath,
    editingSetId,
    creatingType,
    startEdit,
    startCreate,
    handleCloseEdit,
    handleDeleteToken,
    handleMoveToken,
    handleRenameGroup,
    handleDuplicateGroup,
    handleDeleteGroup,
    confirmDialog,
  } = useTokenListActions(activeSetId);
  const { bulkRenameTokens } = useTokenActions();

  return (
    <>
      <div>editingPath: {editingPath ?? 'null'}</div>
      <div>editingSetId: {editingSetId ?? 'null'}</div>
      <div>creatingType: {creatingType ?? 'null'}</div>
      <button type='button' onClick={() => handleDeleteToken('color.brand')}>
        Delete brand
      </button>
      <button
        type='button'
        onClick={() => handleMoveToken('color.brand', SET_ID)}
      >
        Move brand to its own set
      </button>
      <button
        type='button'
        onClick={() => handleRenameGroup('color', 'palette')}
      >
        Rename group
      </button>
      <button type='button' onClick={() => handleDuplicateGroup('color')}>
        Duplicate group
      </button>
      <button type='button' onClick={() => handleDeleteGroup('color')}>
        Trigger delete group
      </button>
      <button
        type='button'
        onClick={() =>
          bulkRenameTokens(SET_ID, [
            { oldPath: 'color.brand', newPath: 'color.cta' },
            { oldPath: 'color.cta', newPath: 'color.brand' },
          ])
        }
      >
        Swap tokens
      </button>
      <button
        type='button'
        onClick={() =>
          bulkRenameTokens(SET_ID, [
            { oldPath: 'color.brand', newPath: 'next.brand' },
            { oldPath: 'color.cta', newPath: 'palette.blocked' },
          ])
        }
      >
        Late conflict rename
      </button>
      <button
        type='button'
        onClick={() => startEdit(SET_ID, BRAND_ID, 'color.brand')}
      >
        Edit brand
      </button>
      <button type='button' onClick={() => startCreate('color')}>
        Create color
      </button>
      <button type='button' onClick={handleCloseEdit}>
        Close edit
      </button>
      {confirmDialog}
    </>
  );
}

describe('useTokenListActions', () => {
  afterEach(() => {
    cleanup();
    clearAllToasts();
  });

  it('deleting a token asks for confirmation, then removes it on confirm', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );

    await user.click(screen.getByRole('button', { name: 'Delete brand' }));

    // Confirmation dialog appears — nothing removed yet.
    expect(screen.getByText(/Delete Token "color.brand"/)).toBeTruthy();
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeDefined();

    // Confirm — the destructive button is labelled "Delete".
    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeUndefined();
    // Sibling untouched.
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.cta')).toBeDefined();
  });

  it('cancelling the delete confirmation leaves the token in place', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );

    await user.click(screen.getByRole('button', { name: 'Delete brand' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeDefined();
  });

  /**
   * Moving a Token to the Set it is already in is nothing at all, so it must
   * not reach the document: no write, no undo entry, and the Token stays put.
   */
  it('moving a Token to its own Set does not touch the document', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    const undoDepth = doc.undo.undoStackLength;

    await user.click(
      screen.getByRole('button', { name: 'Move brand to its own set' }),
    );

    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual([...before]);
    expect(doc.undo.undoStackLength).toBe(undoDepth);
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeDefined();
    expect(getToastsSnapshot()).toHaveLength(0);
  });

  it('renaming a group calls through to the store', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );

    await user.click(screen.getByRole('button', { name: 'Rename group' }));

    expect(getTestToken(doc.tokenStore, SET_ID, 'palette.brand')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'palette.cta')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeUndefined();
  });

  it('duplicating a group calls through to the store', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );

    await user.click(screen.getByRole('button', { name: 'Duplicate group' }));

    // Originals stay; a `-copy` group lands alongside them.
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeDefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'color-copy.brand'),
    ).toBeDefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'color-copy.cta'),
    ).toBeDefined();
  });

  it('bulk group rename supports swaps through one complete batch plan', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );
    const brandBefore = getTestToken(doc.tokenStore, SET_ID, 'color.brand');
    const ctaBefore = getTestToken(doc.tokenStore, SET_ID, 'color.cta');

    await user.click(screen.getByRole('button', { name: 'Swap tokens' }));

    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')?.id).toBe(
      ctaBefore?.id,
    );
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.cta')?.id).toBe(
      brandBefore?.id,
    );
  });

  it('bulk group rename leaves every source untouched when a later destination conflicts', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: (workspace) => {
          seedSet(workspace);
          setTestToken(workspace.tokenStore, SET_ID, 'palette.blocked', {
            name: 'palette.blocked',
            type: 'color',
            value: { type: 'color', source: '#000000ff' },
          });
        },
      },
    );

    await user.click(
      screen.getByRole('button', { name: 'Late conflict rename' }),
    );

    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.cta')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'next.brand')).toBeUndefined();
  });

  it('duplicate group persists zero copies when remote duplicate sources project to one destination', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );
    const ySet = doc.ydoc.getMap<Y.Map<unknown>>('tokenSets').get(SET_ID)!;
    const yTokens = ySet.get('tokens') as Y.Map<Y.Map<unknown>>;
    const duplicate = new Y.Map<unknown>();
    duplicate.set('path', 'color.brand');
    duplicate.set('type', 'color');
    duplicate.set('value', { type: 'color', source: '#ffffffff' });
    yTokens.set(parseTokenId('var-list-brand-remote'), duplicate);

    await user.click(screen.getByRole('button', { name: 'Duplicate group' }));

    expect(
      getTestToken(doc.tokenStore, SET_ID, 'color-copy.brand'),
    ).toBeUndefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'color-copy.cta'),
    ).toBeUndefined();
    await waitFor(() =>
      expect(getToastsSnapshot()).toEqual([
        expect.objectContaining({
          error: true,
          message: expect.stringContaining('duplicate'),
        }),
      ]),
    );
  });

  it('deleting a group asks for confirmation, then removes every member on confirm', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );

    await user.click(
      screen.getByRole('button', { name: 'Trigger delete group' }),
    );
    expect(screen.getByText(/Delete group "color"/)).toBeTruthy();

    // The confirm dialog's destructive button is labelled "Delete group".
    await user.click(screen.getByRole('button', { name: 'Delete group' }));

    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeUndefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.cta')).toBeUndefined();
  });

  it('create / edit state toggles and closes', async () => {
    const { user } = await renderWithDoc(<Harness activeSetId={SET_ID} />, {
      setup: seedSet,
    });

    expect(screen.getByText('editingPath: null')).toBeTruthy();
    expect(screen.getByText('editingSetId: null')).toBeTruthy();
    expect(screen.getByText('creatingType: null')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Edit brand' }));
    expect(screen.getByText('editingPath: color.brand')).toBeTruthy();
    expect(screen.getByText(`editingSetId: ${SET_ID}`)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close edit' }));
    expect(screen.getByText('editingPath: null')).toBeTruthy();
    expect(screen.getByText('editingSetId: null')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Create color' }));
    expect(screen.getByText('creatingType: color')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close edit' }));
    expect(screen.getByText('creatingType: null')).toBeTruthy();
  });

  it('handlers no-op when no set is active', async () => {
    const { user, doc } = await renderWithDoc(<Harness activeSetId={null} />, {
      setup: seedSet,
    });

    await user.click(screen.getByRole('button', { name: 'Delete brand' }));
    // No confirmation dialog, no removal — the guard short-circuits.
    expect(screen.queryByText(/Delete Token/)).toBeNull();
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeDefined();
  });

  it('awaits group action failures and surfaces the existing error toast channel', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );
    vi.spyOn(WorkspaceActionRunner.prototype, 'run').mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'WorkspaceActionFailed',
        message: 'rename failed',
        cause: new Error('rename failed'),
        rolledBack: false,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Rename group' }));

    await waitFor(() =>
      expect(getToastsSnapshot()).toEqual([
        expect.objectContaining({
          error: true,
          message: expect.stringContaining('rename'),
        }),
      ]),
    );
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeDefined();
  });

  it('rechecks actual store conflicts when a queued group rename executes and changes no member', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness activeSetId={SET_ID} />,
      {
        setup: seedSet,
      },
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = WorkspaceActionRunner.prototype.run;
    vi.spyOn(WorkspaceActionRunner.prototype, 'run').mockImplementationOnce(
      async function (this: WorkspaceActionRunner, label, action) {
        await gate;
        return run.call(this, label, action);
      },
    );

    await user.click(screen.getByRole('button', { name: 'Rename group' }));
    setTestToken(doc.tokenStore, SET_ID, 'palette.cta', {
      name: 'palette.cta',
      type: 'color',
      value: { type: 'color', source: '#000000ff' },
    });
    release();

    await waitFor(() =>
      expect(getToastsSnapshot()).toEqual([
        expect.objectContaining({
          error: true,
          message: expect.stringContaining('rename'),
        }),
      ]),
    );
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.brand')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'color.cta')).toBeDefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'palette.brand'),
    ).toBeUndefined();
  });
});
