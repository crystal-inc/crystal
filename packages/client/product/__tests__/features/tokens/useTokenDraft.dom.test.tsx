/**
 * Unit/DOM test for the `useTokenDraft` hook — the create/edit form logic
 * extracted out of `EditTokenModal`. Covers concrete registry-type
 * selection, value reset on type switch, `save` persistence, and re-targeting
 * at mount. The modal's own DOM test suites remain the integration safety net
 * for the rendered UI; this exercises the hook in isolation.
 */
import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { AtomicError, type WorkspaceDoc } from '@repo/workspace';
import { createTokenId, parseTokenId, type Token, type TokenId, type TokenType } from '@repo/engine/tokens';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useTokenDraft } from '@/features/tokens/shared/hooks/useTokenDraft';
import {
  useTokenActions,
  TokenEditPreconditionError,
} from '@/features/editor/core/tokens';
import { getTestToken, setTestToken } from '../../_tokenTestUtils';

const SET_ID = 'draft-set';

async function setup(seed?: (doc: WorkspaceDoc) => void): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  setCurrentDoc(doc);
  doc.tokenStore.addSet({ id: SET_ID, name: 'Tokens', tokens: {} });
  seed?.(doc);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

function renderDraft(
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element,
  init: { editTokenId: TokenId | null; editPath: string | null; defaultType: TokenType | null },
) {
  return renderHook(() => useTokenDraft(SET_ID, {
    editSetId: init.editTokenId === null ? null : SET_ID,
    ...init,
  }), { wrapper });
}

describe('useTokenDraft', () => {
  it('starts on the seeded type and switches to any concrete registry type', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editTokenId: null, editPath: null, defaultType: null });

    // No seed → the first registry type.
    expect(result.current.type).toBe('color');

    act(() => {
      result.current.setType('spacing');
    });

    expect(result.current.type).toBe('spacing');
  });

  it('reaches a composite type directly — there is no grouping to gate on', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editTokenId: null, editPath: null, defaultType: null });

    act(() => {
      result.current.setType('typography');
    });
    act(() => {
      result.current.setName('heading');
    });

    expect(result.current.type).toBe('typography');
    expect(result.current.canSave).toBe(true);
  });

  it('setType resets the value to the new type’s registry default', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editTokenId: null, editPath: null, defaultType: null });

    act(() => {
      result.current.setType('typography');
    });
    expect(result.current.value).toMatchObject({ type: 'typography' });

    act(() => {
      result.current.setType('color');
    });
    expect(result.current.value).toMatchObject({ type: 'color' });
  });

  it('save (create) writes the Token to the store', async () => {
    const { doc, wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editTokenId: null, editPath: null, defaultType: null });

    act(() => {
      result.current.setType('spacing');
    });
    act(() => {
      result.current.setName('gap');
    });

    let outcome: { conflict?: boolean } = {};
    await act(async () => {
      outcome = await result.current.save();
    });

    expect(outcome.conflict).toBeUndefined();
    const stored = getTestToken(doc.tokenStore, SET_ID, 'gap');
    expect(stored?.type).toBe('spacing');
    expect(Object.hasOwn(stored as object, 'scopes')).toBe(false);
  });

  it('awaits a failed create, keeps the draft, and exposes a visible save error', async () => {
    const { doc, wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editTokenId: null, editPath: null, defaultType: 'fontFamily' });
    act(() => result.current.setName('message'));
    doc.tokenStore.removeSet(SET_ID);

    let outcome: {
      conflict?: boolean;
      error?: string;
      createFailure?: { readonly code: string; readonly setId?: string };
    } = {};
    await act(async () => {
      outcome = await result.current.save();
    });

    expect(outcome.error).toBeTruthy();
    expect(outcome.createFailure).toEqual({
      code: 'missing-set',
      setId: SET_ID,
    });
    expect(result.current.saveError).toBe(outcome.error);
    expect(result.current.name).toBe('message');
  });

  it('fails closed when a same-path owner appears before the Product create action', async () => {
    const { doc, wrapper } = await setup((workspace) => {
      setTestToken(workspace.tokenStore, SET_ID, 'message', {
        name: 'message',
        type: 'fontFamily',
        value: { type: 'fontFamily', source: 'existing owner' },
      });
    });
    const { result } = renderHook(() => useTokenActions(), { wrapper });
    const baselineUndoDepth = doc.undo.undoStackLength;

    let outcome: Awaited<ReturnType<typeof result.current.setToken>> | undefined;
    await act(async () => {
      outcome = await result.current.setToken(SET_ID, 'message', {
        name: 'message',
        type: 'fontFamily',
        value: { type: 'fontFamily', source: 'late create' },
      });
    });

    expect(outcome).toMatchObject({
      ok: false,
      error: {
        code: 'create-token-failed',
        cause: { reason: 'TokenNameConflict' },
      },
    });
    expect(getTestToken(doc.tokenStore, SET_ID, 'message')?.value).toEqual({
      type: 'fontFamily',
      source: 'existing owner',
    });
    expect(doc.undo.undoStackLength).toBe(baselineUndoDepth);
  });

  // Re-targeting at runtime is a REMOUNT with a fresh init (the modal is keyed on
  // its target — reset-with-key), so seeding is verified by MOUNTING with each
  // init, which is exactly the path a remount takes.
  it('seeds edit mode from an existing target at mount', async () => {
    const brandId = parseTokenId('var-brand-draft');
    const seed = (doc: WorkspaceDoc) => {
      setTestToken(doc.tokenStore, SET_ID, 'brand', {
        id: brandId,
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
        description: 'Brand color',
      } satisfies Token);
    };
    const { wrapper } = await setup(seed);

    const { result } = renderDraft(wrapper, { editTokenId: brandId, editPath: 'brand', defaultType: null });

    expect(result.current.isEditMode).toBe(true);
    expect(result.current.name).toBe('brand');
    expect(result.current.type).toBe('color');
    expect(result.current.description).toBe('Brand color');
  });

  it('previews edit values in memory and releases the owner when the draft unmounts', async () => {
    const brandId = parseTokenId('var-live-draft');
    const { doc, wrapper } = await setup((workspace) => {
      workspace.tokenStore.setTokenSetStatus(SET_ID, 'enabled');
      setTestToken(workspace.tokenStore, SET_ID, 'brand', {
        id: brandId,
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      });
    });
    const before = Y.encodeStateVector(doc.ydoc);
    const draft = renderDraft(wrapper, {
      editTokenId: brandId,
      editPath: 'brand',
      defaultType: null,
    });

    act(() => {
      draft.result.current.setValue({ type: 'color', source: '#00ff00ff' });
    });

    expect(doc.tokenStore.resolve('brand')).toMatchObject({
      kind: 'Resolved',
      value: { r: 0, g: 1, b: 0, a: 1 },
    });
    expect(doc.tokenStore.getToken(brandId)?.value).toEqual({
      type: 'color',
      source: '#ff0000ff',
    });
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);

    draft.unmount();
    expect(doc.tokenStore.resolve('brand')).toMatchObject({
      kind: 'Resolved',
      value: { r: 1, g: 0, b: 0, a: 1 },
    });
  });

  it('seeds create mode from a default type at mount', async () => {
    const { wrapper } = await setup();

    const { result } = renderDraft(wrapper, { editTokenId: null, editPath: null, defaultType: 'spacing' });

    expect(result.current.isEditMode).toBe(false);
    expect(result.current.name).toBe('');
    expect(result.current.type).toBe('spacing');
  });

  it('the atomic edit precondition never mutates a replacement at the same path', async () => {
    const originalId = parseTokenId('var-precondition-original');
    const { doc, wrapper } = await setup((workspace) => {
      setTestToken(workspace.tokenStore, SET_ID, 'brand', {
        id: originalId,
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      });
    });
    const { result } = renderHook(() => useTokenActions(), { wrapper });
    const set = doc.ydoc.getMap<Y.Map<unknown>>('sets').get(SET_ID)!;
    const tokens = set.get('tokens') as Y.Map<Y.Map<unknown>>;
    const replacementId = createTokenId();
    doc.ydoc.transact(() => {
      tokens.delete(originalId);
      const replacement = new Y.Map<unknown>();
      replacement.set('path', 'brand');
      replacement.set('type', 'string');
      replacement.set('value', { type: 'string', source: 'remote' });
      tokens.set(replacementId, replacement);
    }, 'remote');
    const before = Y.encodeStateAsUpdate(doc.ydoc);

    try {
      await result.current.updateTokenAtomic({
        tokenId: originalId,
        setId: SET_ID,
        expectedPath: 'brand',
        newPath: 'brand',
        token: {
          name: 'brand',
          type: 'color',
          value: { type: 'color', source: '#00ff00ff' },
        },
      });
      throw new Error('expected stale edit rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(AtomicError);
      expect((error as AtomicError).cause).toBeInstanceOf(TokenEditPreconditionError);
    }
    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual([...before]);
    expect(doc.tokenStore.getToken(replacementId)?.value).toEqual({
      type: 'string', source: 'remote',
    });
  });
});
