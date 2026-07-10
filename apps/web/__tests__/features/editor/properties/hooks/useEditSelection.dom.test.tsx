/**
 * `useEditSelection` is the multi-id property write fan-out. The fix under test:
 * ANY number of ids writes SYNCHRONOUSLY through the active SceneGraph's
 * undo-tracked `batchUpdate` (the SAME primitive the single-id path uses), so a
 * live drag (the color picker fires `onChange` on every pointermove) stays
 * responsive on every id at once AND the whole gesture collapses to ONE undo
 * entry — no async `doc.atomic`, no per-frame `stopCapturing` boundary.
 *
 * These assert against the real graph + undo stack (never callback spies).
 */
import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { createNode } from '@repo/engine/nodes';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  page.sceneGraph.addNode({ ...createNode('rect', { appearance: { opacity: 1 } }), id: 'a' });
  page.sceneGraph.addNode({ ...createNode('rect', { appearance: { opacity: 1 } }), id: 'b' });
  attachSceneGraph(page.sceneGraph);
  // Close the seed's capture window so each test's edit is a fresh discrete
  // action — the >500ms gap a real user leaves between creating and editing.
  doc.undo.stopCapturing();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

const setOpacity =
  (doc: WorkspaceDoc, value: number) =>
  (id: string) =>
    doc.getPages()[0].sceneGraph.updateComponent(id, 'appearance', { opacity: value });

describe('useEditSelection', () => {
  it('fans a multi-id edit out to EVERY id synchronously (no await)', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];

    const { result } = renderHook(() => useEditSelection(['a', 'b']), { wrapper });
    // `act` with a synchronous callback returns synchronously — so reading the
    // graph immediately after proves the fan-out completed with no microtask.
    act(() => {
      result.current('Set opacity', setOpacity(doc, 0.4));
    });

    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(0.4);
    expect(page.sceneGraph.getNode('b')?.components.appearance.opacity).toBe(0.4);
  });

  it('produces ONE undo entry for a multi-id edit; one undo reverts every id', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useEditSelection(['a', 'b']), { wrapper });
    act(() => {
      result.current('Set opacity', setOpacity(doc, 0.4));
    });

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    // The coalesced entry carries the passed label (undo menu shows the action).
    expect(doc.undo.peekUndoLabel()).toBe('Set opacity');

    act(() => {
      doc.undo.undo();
    });
    // A single undo reverts BOTH ids together — one atomic gesture.
    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(1);
    expect(page.sceneGraph.getNode('b')?.components.appearance.opacity).toBe(1);
  });

  it('collapses a rapid successive-edit burst (a live drag) into ONE undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useEditSelection(['a', 'b']), { wrapper });
    // A live color-picker drag: several onChange edits in one synchronous burst,
    // no intervening discrete action. They must coalesce, not spam the stack.
    act(() => {
      for (const value of [0.9, 0.8, 0.7, 0.6, 0.5]) {
        result.current('Set opacity', setOpacity(doc, value));
      }
    });

    // Five edits → ONE undo entry (anti-spam), final value on every id.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    // The coalesced burst keeps the label from its first frame.
    expect(doc.undo.peekUndoLabel()).toBe('Set opacity');
    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(0.5);
    expect(page.sceneGraph.getNode('b')?.components.appearance.opacity).toBe(0.5);

    act(() => {
      doc.undo.undo();
    });
    // One undo unwinds the whole burst on both ids.
    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(1);
    expect(page.sceneGraph.getNode('b')?.components.appearance.opacity).toBe(1);
  });

  it('takes the same synchronous path for a single id', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];

    const { result } = renderHook(() => useEditSelection(['a']), { wrapper });
    act(() => {
      result.current('Set opacity', setOpacity(doc, 0.2));
    });

    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(0.2);
  });

  it('no-ops on an empty id list (never throws, never writes)', async () => {
    const { doc, wrapper } = await setup();
    const baseline = doc.undo.undoStackLength;

    const { result } = renderHook(() => useEditSelection([]), { wrapper });
    act(() => {
      result.current('Set opacity', setOpacity(doc, 0.4));
    });

    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});
