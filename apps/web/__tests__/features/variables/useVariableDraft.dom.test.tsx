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
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { GENERAL_TYPE_OPTIONS, type Variable, type VariableType } from '@repo/engine/variables';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useVariableDraft } from '@/features/variables/shared/hooks/useVariableDraft';

const SET_ID = 'draft-set';

async function setup(seed?: (doc: WorkspaceDoc) => void): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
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
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element,
  init: { editPath: string | null; defaultType: VariableType | null },
) {
  return renderHook(() => useVariableDraft(SET_ID, init), { wrapper });
}

describe('useVariableDraft', () => {
  it('Number specialized to Spacing resolves type=spacing', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editPath: null, defaultType: null });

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
    const { result } = renderDraft(wrapper, { editPath: null, defaultType: null });

    act(() => {
      result.current.selectGeneral(findGeneral('number'));
    });

    expect(result.current.childType).toBeNull();
    expect(result.current.resolvedType).toBe('number');
    expect(result.current.type).toBe('number');
  });

  it('a grouping (Combination) has resolvedType null until a child is chosen; canSave gated', async () => {
    const { wrapper } = await setup();
    const { result } = renderDraft(wrapper, { editPath: null, defaultType: null });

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
    const { result } = renderDraft(wrapper, { editPath: null, defaultType: null });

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
    const { result } = renderDraft(wrapper, { editPath: null, defaultType: null });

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
    const stored = doc.variableStore.getVariable(SET_ID, 'gap');
    expect(stored?.type).toBe('spacing');
  });

  // Re-targeting at runtime is a REMOUNT with a fresh init (the modal is keyed on
  // its target — reset-with-key), so seeding is verified by MOUNTING with each
  // init, which is exactly the path a remount takes.
  it('seeds edit mode from an existing target at mount', async () => {
    const seed = (doc: WorkspaceDoc) => {
      doc.variableStore.setVariable(SET_ID, 'brand', {
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
        description: 'Brand color',
      } satisfies Variable);
    };
    const { wrapper } = await setup(seed);

    const { result } = renderDraft(wrapper, { editPath: 'brand', defaultType: null });

    expect(result.current.isEditMode).toBe(true);
    expect(result.current.name).toBe('brand');
    expect(result.current.type).toBe('color');
    expect(result.current.description).toBe('Brand color');
  });

  it('seeds create mode from a default type at mount', async () => {
    const { wrapper } = await setup();

    const { result } = renderDraft(wrapper, { editPath: null, defaultType: 'spacing' });

    expect(result.current.isEditMode).toBe(false);
    expect(result.current.name).toBe('');
    expect(result.current.type).toBe('spacing');
  });
});

/** Resolve a general bucket's option object from the engine's funnel vocabulary. */
function findGeneral(general: string) {
  const opt = GENERAL_TYPE_OPTIONS.find((o) => o.general === general);
  if (!opt) throw new Error(`unknown general bucket ${general}`);
  return opt;
}
