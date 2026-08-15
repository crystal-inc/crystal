/**
 * Unit/DOM test for the `useVariableDraft` hook — the create/edit form logic
 * extracted out of `EditVariableModal`. Covers the type funnel resolution,
 * grouping gating, scope/value reset on type switch, `save` persistence, and
 * `reset` re-targeting. The modal's own DOM test suites remain the integration
 * safety net for the rendered UI; this exercises the hook in isolation.
 */
import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { AtomicError, type WorkspaceDoc } from '@repo/workspace';
import { GENERAL_TYPE_OPTIONS, createVariableId, parseVariableId, type Variable, type VariableId, type VariableType } from '@repo/engine/variables';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useVariableDraft } from '@/features/variables/shared/hooks/useVariableDraft';
import {
  useVariableActions,
  VariableEditPreconditionError,
} from '@/features/editor/core/variables';
import { getTestVariable, setTestVariable } from '../../_variableTestUtils';

const SET_ID = 'draft-set';

async function setup(seed?: (doc: WorkspaceDoc) => void): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  setCurrentDoc(doc);
  doc.variableStore.addSet({ id: SET_ID, name: 'Tokens', variables: {} });
  seed?.(doc);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

function renderDraft(
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element,
  init: { editVariableId: VariableId | null; editPath: string | null; defaultType: VariableType | null },
) {
  return renderHook(() => useVariableDraft(SET_ID, {
    editSetId: init.editVariableId === null ? null : SET_ID,
    ...init,
  }), { wrapper });
}

describe('useVariableDraft', () => {
  it('Number specialized to Spacing resolves type=spacing', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editVariableId: null, editPath: null, defaultType: null });

    // Start = first bucket (Color).
    expect(result.current.generalOption.general).toBe('color');

    act(() => {
      result.current.selectGeneral(findGeneral('number'));
    });
    act(() => {
      result.current.selectChild('spacing');
    });

    expect(result.current.resolvedType).toBe('spacing');
    expect(result.current.type).toBe('spacing');
  });

  it('unspecialized Number resolves type=number', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editVariableId: null, editPath: null, defaultType: null });

    act(() => {
      result.current.selectGeneral(findGeneral('number'));
    });

    expect(result.current.childType).toBeNull();
    expect(result.current.resolvedType).toBe('number');
    expect(result.current.type).toBe('number');
  });

  it('a grouping (Combination) has resolvedType null until a child is chosen; canSave gated', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editVariableId: null, editPath: null, defaultType: null });

    act(() => {
      result.current.selectGeneral(findGeneral('combination'));
    });
    act(() => {
      result.current.setName('heading');
    });

    expect(result.current.resolvedType).toBeNull();
    // type falls back to 'color' so the value input stays renderable
    expect(result.current.type).toBe('color');
    expect(result.current.canSave).toBe(false);

    act(() => {
      result.current.selectChild('typography');
    });
    expect(result.current.resolvedType).toBe('typography');
    expect(result.current.canSave).toBe(true);
  });

  it('selectGeneral clears scopes and resets the value', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editVariableId: null, editPath: null, defaultType: null });

    // Move to a numeric type that has scopes, set one.
    act(() => {
      result.current.selectGeneral(findGeneral('number'));
    });
    act(() => {
      result.current.selectChild('borderWidth');
    });
    act(() => {
      result.current.toggleScope('STROKE_FLOAT');
    });
    expect(result.current.scopes).toContain('STROKE_FLOAT');

    // Switch the general bucket — scopes clear and value resets to the new default.
    act(() => {
      result.current.selectGeneral(findGeneral('color'));
    });
    expect(result.current.scopes).toEqual([]);
    expect(result.current.type).toBe('color');
  });

  it('save (create) writes the variable to the store', async () => {
    const { doc, wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editVariableId: null, editPath: null, defaultType: null });

    act(() => {
      result.current.selectGeneral(findGeneral('number'));
    });
    act(() => {
      result.current.selectChild('spacing');
    });
    act(() => {
      result.current.setName('gap');
    });

    let outcome: { conflict?: boolean } = {};
    await act(async () => {
      outcome = await result.current.save();
    });

    expect(outcome.conflict).toBeUndefined();
    const stored = getTestVariable(doc.variableStore, SET_ID, 'gap');
    expect(stored?.type).toBe('spacing');
  });

  it('awaits a failed create, keeps the draft, and exposes a visible save error', async () => {
    const { doc, wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editVariableId: null, editPath: null, defaultType: 'string' });
    act(() => result.current.setName('message'));
    doc.variableStore.removeSet(SET_ID);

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
      setTestVariable(workspace.variableStore, SET_ID, 'message', {
        name: 'message',
        type: 'string',
        value: { type: 'string', source: 'existing owner' },
      });
    });
    const { result } = renderHook(() => useVariableActions(), { wrapper });
    const baselineUndoDepth = doc.undo.undoStackLength;

    let outcome: Awaited<ReturnType<typeof result.current.setVariable>> | undefined;
    await act(async () => {
      outcome = await result.current.setVariable(SET_ID, 'message', {
        name: 'message',
        type: 'string',
        value: { type: 'string', source: 'late create' },
      });
    });

    expect(outcome).toMatchObject({
      ok: false,
      error: {
        code: 'create-token-failed',
        cause: { reason: 'VariableNameConflict' },
      },
    });
    expect(getTestVariable(doc.variableStore, SET_ID, 'message')?.value).toEqual({
      type: 'string',
      source: 'existing owner',
    });
    expect(doc.undo.undoStackLength).toBe(baselineUndoDepth);
  });

  // Re-targeting at runtime is a REMOUNT with a fresh init (the modal is keyed on
  // its target — reset-with-key), so seeding is verified by MOUNTING with each
  // init, which is exactly the path a remount takes.
  it('seeds edit mode from an existing target at mount', async () => {
    const brandId = parseVariableId('var-brand-draft');
    const seed = (doc: WorkspaceDoc) => {
      setTestVariable(doc.variableStore, SET_ID, 'brand', {
        id: brandId,
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
        description: 'Brand color',
      } satisfies Variable);
    };
    const { wrapper } = await setup(seed);

    const { result } = renderDraft(wrapper, { editVariableId: brandId, editPath: 'brand', defaultType: null });

    expect(result.current.isEditMode).toBe(true);
    expect(result.current.name).toBe('brand');
    expect(result.current.type).toBe('color');
    expect(result.current.description).toBe('Brand color');
  });

  it('previews edit values in memory and releases the owner when the draft unmounts', async () => {
    const brandId = parseVariableId('var-live-draft');
    const { doc, wrapper } = await setup((workspace) => {
      workspace.variableStore.setSetStatus(SET_ID, 'enabled');
      setTestVariable(workspace.variableStore, SET_ID, 'brand', {
        id: brandId,
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      });
    });
    const before = Y.encodeStateVector(doc.ydoc);
    const draft = renderDraft(wrapper, {
      editVariableId: brandId,
      editPath: 'brand',
      defaultType: null,
    });

    act(() => {
      draft.result.current.setValue({ type: 'color', source: '#00ff00ff' });
    });

    expect(doc.variableStore.resolve('brand')).toMatchObject({
      kind: 'Resolved',
      value: { r: 0, g: 1, b: 0, a: 1 },
    });
    expect(doc.variableStore.getVariable(brandId)?.value).toEqual({
      type: 'color',
      source: '#ff0000ff',
    });
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);

    draft.unmount();
    expect(doc.variableStore.resolve('brand')).toMatchObject({
      kind: 'Resolved',
      value: { r: 1, g: 0, b: 0, a: 1 },
    });
  });

  it('seeds create mode from a default type at mount', async () => {
    const { wrapper } = await setup();

    const { result } = renderDraft(wrapper, { editVariableId: null, editPath: null, defaultType: 'spacing' });

    expect(result.current.isEditMode).toBe(false);
    expect(result.current.name).toBe('');
    expect(result.current.type).toBe('spacing');
  });

  it('the atomic edit precondition never mutates a replacement at the same path', async () => {
    const originalId = parseVariableId('var-precondition-original');
    const { doc, wrapper } = await setup((workspace) => {
      setTestVariable(workspace.variableStore, SET_ID, 'brand', {
        id: originalId,
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      });
    });
    const { result } = renderHook(() => useVariableActions(), { wrapper });
    const set = doc.ydoc.getMap<Y.Map<unknown>>('sets').get(SET_ID)!;
    const variables = set.get('variables') as Y.Map<Y.Map<unknown>>;
    const replacementId = createVariableId();
    doc.ydoc.transact(() => {
      variables.delete(originalId);
      const replacement = new Y.Map<unknown>();
      replacement.set('path', 'brand');
      replacement.set('type', 'string');
      replacement.set('value', { type: 'string', source: 'remote' });
      variables.set(replacementId, replacement);
    }, 'remote');
    const before = Y.encodeStateAsUpdate(doc.ydoc);

    try {
      await result.current.updateVariableAtomic({
        variableId: originalId,
        setId: SET_ID,
        expectedPath: 'brand',
        newPath: 'brand',
        variable: {
          name: 'brand',
          type: 'color',
          value: { type: 'color', source: '#00ff00ff' },
        },
      });
      throw new Error('expected stale edit rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(AtomicError);
      expect((error as AtomicError).cause).toBeInstanceOf(VariableEditPreconditionError);
    }
    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual([...before]);
    expect(doc.variableStore.getVariable(replacementId)?.value).toEqual({
      type: 'string', source: 'remote',
    });
  });
});

/** Resolve a general bucket's option object from the engine's funnel vocabulary. */
function findGeneral(general: string) {
  const opt = GENERAL_TYPE_OPTIONS.find((o) => o.general === general);
  if (!opt) throw new Error(`unknown general bucket ${general}`);
  return opt;
}
