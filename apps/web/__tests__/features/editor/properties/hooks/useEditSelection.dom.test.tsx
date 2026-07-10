/**
 * `useEditSelection` is the multi-id property write fan-out. It routes through
 * the live-gesture binding (`useLiveGesture`): OUTSIDE a gesture each call is one
 * discrete `doc.atomic` — all per-id writes in ONE Yjs transaction (one shadow
 * rebuild, one undo entry that reverts every id together). The batch-on-release
 * coalescing of a live drag is the gesture primitive's job and is covered by
 * `useLiveGesture.dom.test.tsx`, not here.
 *
 * `doc.atomic` is async (serialized through the ActionQueue), so a discrete edit
 * lands a microtask later — the tests `await act(async …)` to flush it. Asserts
 * against the real graph + undo stack, never callback spies.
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
  it('fans a discrete edit out to EVERY id in ONE undo entry; one undo reverts all', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useEditSelection(['a', 'b']), { wrapper });
    await act(async () => {
      result.current('Set opacity', setOpacity(doc, 0.4));
    });

    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(0.4);
    expect(page.sceneGraph.getNode('b')?.components.appearance.opacity).toBe(0.4);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Set opacity');

    act(() => {
      doc.undo.undo();
    });
    // A single undo reverts BOTH ids together — one atomic edit.
    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(1);
    expect(page.sceneGraph.getNode('b')?.components.appearance.opacity).toBe(1);
  });

  it('two discrete edits are TWO isolated undo entries (no time-coalescing)', async () => {
    const { doc, wrapper } = await setup();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useEditSelection(['a', 'b']), { wrapper });
    await act(async () => {
      result.current('Set opacity', setOpacity(doc, 0.4));
    });
    await act(async () => {
      result.current('Set opacity', setOpacity(doc, 0.2));
    });

    // `doc.atomic` isolates (stopCapturing at open + commit), so back-to-back
    // discrete edits never merge — undoing once returns to the first edit's value.
    expect(doc.undo.undoStackLength).toBe(baseline + 2);
    expect(doc.getPages()[0].sceneGraph.getNode('a')?.components.appearance.opacity).toBe(0.2);
  });

  it('takes the same fan-out path for a single id', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];

    const { result } = renderHook(() => useEditSelection(['a']), { wrapper });
    await act(async () => {
      result.current('Set opacity', setOpacity(doc, 0.2));
    });

    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(0.2);
  });

  it('no-ops on an empty id list (never throws, never writes)', async () => {
    const { doc, wrapper } = await setup();
    const baseline = doc.undo.undoStackLength;

    const { result } = renderHook(() => useEditSelection([]), { wrapper });
    await act(async () => {
      result.current('Set opacity', setOpacity(doc, 0.4));
    });

    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});
