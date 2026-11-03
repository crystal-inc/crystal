/**
 * Unit/DOM test for the `useTokenDraft` hook — the create/edit form logic
 * behind `TokenEditorPopover`. Covers concrete registry-type
 * selection, value reset on type switch, `save` persistence, and re-targeting
 * at mount. The editor's own DOM test suites remain the integration safety net
 * for the rendered UI; this exercises the hook in isolation.
 */
import { describe, expect, it } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { AtomicError, type WorkspaceDoc } from '@repo/workspace';
import {
  createTokenId,
  parseTokenId,
  type Token,
  type TokenId,
  type TokenType,
} from '@repo/engine/tokens';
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
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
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
  init: {
    editTokenId: TokenId | null;
    editPath: string | null;
    defaultType: TokenType | null;
  },
) {
  return renderHook(
    () =>
      useTokenDraft(SET_ID, {
        editSetId: init.editTokenId === null ? null : SET_ID,
        ...init,
      }),
    { wrapper },
  );
}

describe('useTokenDraft', () => {
  it('takes its type from the group that opened it, and falls back to the first', async () => {
    const { wrapper } = await setup();

    // The type is not chosen in the form — it arrives with it, from the type
    // group whose `+` was pressed.
    const seeded = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'spacing',
    });
    expect(seeded.result.current.type).toBe('spacing');

    // No seed can only happen to a caller that has none to give; the first
    // registry type is the floor, never a prompt to pick one.
    const unseeded = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: null,
    });
    expect(unseeded.result.current.type).toBe('color');
  });

  it('opens Typography with complete defaults and only requires a name to save', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'typography',
    });

    expect(result.current.canSave).toBe(false);
    act(() => result.current.setName('heading'));

    expect(result.current.type).toBe('typography');
    expect(result.current.canSave).toBe(true);
  });

  it('keeps atomic text and numbers blank while retaining color, select and Effect defaults', async () => {
    const { wrapper } = await setup();

    const numeric = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'spacing',
    });
    expect(numeric.result.current.value).toEqual({
      type: 'spacing',
      source: '',
    });

    const text = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'fontFamily',
    });
    expect(text.result.current.value).toEqual({
      type: 'fontFamily',
      source: '',
    });

    const enumerated = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'textCase',
    });
    expect(enumerated.result.current.value).toEqual({
      type: 'textCase',
      source: 'none',
    });

    const color = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'color',
    });
    expect(color.result.current.value).toEqual({
      type: 'color',
      source: '#000000ff',
    });

    // Effect opens with the complete registry value, without an opacity override.
    const composite = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'effect',
    });
    expect(composite.result.current.value).toEqual({
      type: 'effect',
      parts: {
        type: 'dropShadow',
        color: '#00000040',
        x: '0',
        y: '4',
        radius: '8',
        spread: '0',
      },
    });
  });

  it('refuses to save while the value is empty, and names the empty slot', async () => {
    const { doc, wrapper } = await setup();
    const { result } = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'spacing',
    });

    act(() => result.current.setName('gap'));

    // Named but unvalued: the same refusal an empty name gets, said in the
    // same place the other value validators speak.
    expect(result.current.canSave).toBe(false);
    expect(result.current.validationError).toBe('Value cannot be empty');

    await act(async () => {
      await result.current.save();
    });
    expect(getTestToken(doc.tokenStore, SET_ID, 'gap')).toBeUndefined();

    act(() => result.current.setValue({ type: 'spacing', source: '8' }));
    expect(result.current.validationError).toBeNull();
    expect(result.current.canSave).toBe(true);
  });

  it.each([
    { type: 'typography', label: 'Font family' },
    { type: 'effect', label: 'X' },
  ] as const)(
    'blocks saving $type after a required default is cleared',
    async ({ type, label }) => {
      const { doc, wrapper } = await setup();
      const { result } = renderDraft(wrapper, {
        editTokenId: null,
        editPath: null,
        defaultType: type,
      });
      act(() => result.current.setName('example'));
      expect(result.current.canSave).toBe(true);

      act(() => {
        const value = result.current.value;
        if (value.type === 'typography' && value.parts) {
          result.current.setValue({
            ...value,
            parts: { ...value.parts, fontFamily: '' },
          });
        } else if (
          value.type === 'effect' &&
          value.parts &&
          'x' in value.parts
        ) {
          result.current.setValue({
            ...value,
            parts: { ...value.parts, x: '' },
          });
        } else {
          throw new Error('Expected a seeded Typography or shadow value');
        }
      });

      expect(result.current.validationError).toBe(`${label} cannot be empty`);
      expect(result.current.canSave).toBe(false);
      await act(async () => {
        await result.current.save();
      });
      expect(getTestToken(doc.tokenStore, SET_ID, 'example')).toBeUndefined();
    },
  );

  it('save (create) writes the Token to the store', async () => {
    const { doc, wrapper } = await setup();
    const { result } = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'spacing',
    });

    act(() => {
      result.current.setName('gap');
      result.current.setValue({ type: 'spacing', source: '8' });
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
    const { result } = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'fontFamily',
    });
    act(() => {
      result.current.setName('message');
      result.current.setValue({ type: 'fontFamily', source: 'Inter' });
    });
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

    let outcome:
      | Awaited<ReturnType<typeof result.current.setToken>>
      | undefined;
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

    const { result } = renderDraft(wrapper, {
      editTokenId: brandId,
      editPath: 'brand',
      defaultType: null,
    });

    expect(result.current.isEditMode).toBe(true);
    expect(result.current.name).toBe('brand');
    expect(result.current.type).toBe('color');
    expect(result.current.description).toBe('Brand color');
  });

  it('previews edit values in memory and commits a valid pending edit when the draft unmounts', async () => {
    const brandId = parseTokenId('var-preview-draft');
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

    // Unmounting (a panel closed, the editor re-targeted) is not "discard".
    draft.unmount();
    await waitFor(() =>
      expect(doc.tokenStore.getToken(brandId)?.value).toEqual({
        type: 'color',
        source: '#00ff00ff',
      }),
    );
  });

  it('discards an invalid pending edit and releases the owner when the draft unmounts', async () => {
    const brandId = parseTokenId('var-preview-invalid');
    const { doc, wrapper } = await setup((workspace) => {
      workspace.tokenStore.setTokenSetStatus(SET_ID, 'enabled');
      setTestToken(workspace.tokenStore, SET_ID, 'brand', {
        id: brandId,
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      });
    });
    const draft = renderDraft(wrapper, {
      editTokenId: brandId,
      editPath: 'brand',
      defaultType: null,
    });

    act(() => {
      draft.result.current.setValue({ type: 'color', source: '#00ff00ff' });
      draft.result.current.setName('');
    });

    draft.unmount();
    expect(doc.tokenStore.resolve('brand')).toMatchObject({
      kind: 'Resolved',
      value: { r: 1, g: 0, b: 0, a: 1 },
    });
    expect(doc.tokenStore.getToken(brandId)?.value).toEqual({
      type: 'color',
      source: '#ff0000ff',
    });
  });

  it('seeds create mode from a default type at mount', async () => {
    const { wrapper } = await setup();

    const { result } = renderDraft(wrapper, {
      editTokenId: null,
      editPath: null,
      defaultType: 'spacing',
    });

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
    // A remote peer replaces the token: flat records keyed by id, membership
    // carried as `setId`.
    const tokens = doc.ydoc.getMap<Y.Map<unknown>>('tokens');
    const replacementId = createTokenId();
    doc.ydoc.transact(() => {
      tokens.delete(originalId);
      const replacement = new Y.Map<unknown>();
      replacement.set('setId', SET_ID);
      replacement.set('path', 'brand');
      replacement.set('type', 'number');
      replacement.set('value', { type: 'number', source: '7' });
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
      expect((error as AtomicError).cause).toBeInstanceOf(
        TokenEditPreconditionError,
      );
    }
    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual([...before]);
    expect(doc.tokenStore.getToken(replacementId)?.value).toEqual({
      type: 'number',
      source: '7',
    });
  });

  it('discard drops a previewed edit and writes nothing when the draft unmounts', async () => {
    const brandId = parseTokenId('var-discard-draft');
    const { doc, wrapper } = await setup((workspace) => {
      workspace.tokenStore.setTokenSetStatus(SET_ID, 'enabled');
      setTestToken(workspace.tokenStore, SET_ID, 'brand', {
        id: brandId,
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      });
    });
    const undoBefore = doc.undo.undoStackLength;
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

    act(() => {
      draft.result.current.discard();
    });
    expect(doc.tokenStore.resolve('brand')).toMatchObject({
      kind: 'Resolved',
      value: { r: 1, g: 0, b: 0, a: 1 },
    });

    draft.unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(doc.tokenStore.getToken(brandId)?.value).toEqual({
      type: 'color',
      source: '#ff0000ff',
    });
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });
});

describe('useTokenDraft — create-mode type switching', () => {
  it('switches the type and resets the value to that type’s initial value', async () => {
    const { wrapper } = await setup();
    const { result } = renderHook(
      () =>
        useTokenDraft(SET_ID, {
          editSetId: null,
          editTokenId: null,
          editPath: null,
          defaultType: 'color',
        }),
      { wrapper },
    );
    act(() => result.current.setValue({ type: 'color', source: '#ff0000ff' }));
    act(() => result.current.setType('spacing'));
    expect(result.current.type).toBe('spacing');
    expect(result.current.value).toEqual({ type: 'spacing', source: '' });
  });

  it('keeps the typed value when the already-selected type is chosen again', async () => {
    const { wrapper } = await setup();
    const { result } = renderHook(
      () =>
        useTokenDraft(SET_ID, {
          editSetId: null,
          editTokenId: null,
          editPath: null,
          defaultType: 'color',
        }),
      { wrapper },
    );
    act(() => result.current.setValue({ type: 'color', source: '#ff0000ff' }));
    act(() => result.current.setType('color'));
    expect(result.current.value).toEqual({
      type: 'color',
      source: '#ff0000ff',
    });
  });

  it('clears a previous save error when the type changes', async () => {
    const { doc, wrapper } = await setup();
    const { result } = renderHook(
      () =>
        useTokenDraft(SET_ID, {
          editSetId: null,
          editTokenId: null,
          editPath: null,
          defaultType: 'fontFamily',
        }),
      { wrapper },
    );
    act(() => {
      result.current.setName('message');
      result.current.setValue({ type: 'fontFamily', source: 'Inter' });
    });
    doc.tokenStore.removeSet(SET_ID);
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.saveError).toBeTruthy();
    act(() => result.current.setType('spacing'));
    expect(result.current.saveError).toBeNull();
  });

  it('ignores a type switch in edit mode', async () => {
    const tokenId = createTokenId();
    const { wrapper } = await setup((doc) => {
      setTestToken(doc.tokenStore, SET_ID, 'space.md', {
        id: tokenId,
        name: 'space.md',
        type: 'spacing',
        value: { type: 'spacing', source: '16' },
      });
    });
    const { result } = renderHook(
      () =>
        useTokenDraft(null, {
          editSetId: SET_ID,
          editTokenId: tokenId,
          editPath: 'space.md',
          defaultType: null,
        }),
      { wrapper },
    );
    act(() => result.current.setType('color'));
    expect(result.current.type).toBe('spacing');
  });
});
