import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
/**
 * `useEditSelection` is the semantic multi-target property write fan-out. It
 * routes per-id intents through `useLiveEditSession`:
 *
 * - **Typed edit** (no active gesture) — each call is one discrete `doc.atomic`:
 *   all per-id patches land in ONE Yjs transaction (one shadow rebuild, one undo
 *   entry that reverts every id together).
 * - **Scrub** (begin → edit×N → commit) — every call previews on the overlay and
 *   the whole gesture collapses to a SINGLE undo entry on release (pause-proof).
 *   The committed graph is NEVER touched during the previews, so there is nothing
 *   to coalesce and a mid-gesture pause can't split it.
 *
 * `doc.atomic` is async (serialized through the ActionQueue), so a discrete edit
 * lands a microtask later — the tests `await act(async …)` to flush it. Asserts
 * against the real graph + undo stack + LocalScene overlay, never callback spies.
 */
import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene, type ResolvedSceneTarget } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';

import { createTestNode } from '@repo/engine/testing';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  localScene: LocalScene;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0];
  page.sceneGraph.addNode({
    ...createTestNode('rect', { appearance: { opacity: 1 } }),
    id: 'a',
  });
  page.sceneGraph.addNode({
    ...createTestNode('rect', { appearance: { opacity: 1 } }),
    id: 'b',
  });
  attachSceneGraph(page.sceneGraph);
  setCurrentDoc(doc);
  // The discrete write routes through `state.commit` → the active doc; a scrub's
  // previews land on this LocalScene (the same handle production publishes).
  const localScene = new LocalScene(page.sceneGraph);
  setCurrentLocalScene(localScene);
  // Close the seed's capture window so each test's edit is a fresh discrete
  // action — the >500ms gap a real user leaves between creating and editing.
  doc.undo.stopCapturing();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, localScene, wrapper };
}

const setOpacityIntent =
  (value: number) =>
  ({ target }: ResolvedSceneTarget) => ({
    kind: 'set-property' as const,
    target,
    property: {
      kind: 'component-field' as const,
      component: 'appearance' as const,
      path: ['opacity'] as const,
    },
    value,
  });

const opacity = (doc: WorkspaceDoc, id: string) =>
  doc.getPages()[0].sceneGraph.getNode(id)?.components.appearance.opacity;

/** renderHook value: both the fan-out and the gesture lifecycle. */
const useHarness = (ids: readonly string[]) => ({
  edit: useEditSelection(useResolvedNodeTargets(ids)),
  gesture: useLiveEditSession(),
});

describe('useEditSelection', () => {
  it('fans a typed edit out to EVERY id in ONE undo entry; one undo reverts all', async () => {
    const { doc, wrapper } = await setup();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useHarness(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.edit('Set opacity', setOpacityIntent(0.4));
    });

    expect(opacity(doc, 'a')).toBe(0.4);
    expect(opacity(doc, 'b')).toBe(0.4);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Set opacity');

    act(() => {
      doc.undo.undo();
    });
    // A single undo reverts BOTH ids together — one atomic edit.
    expect(opacity(doc, 'a')).toBe(1);
    expect(opacity(doc, 'b')).toBe(1);
  });

  it('two typed edits are TWO isolated undo entries (no time-coalescing)', async () => {
    const { doc, wrapper } = await setup();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useHarness(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.edit('Set opacity', setOpacityIntent(0.4));
    });
    await act(async () => {
      result.current.edit('Set opacity', setOpacityIntent(0.2));
    });

    // `doc.atomic` isolates (stopCapturing at open + commit), so back-to-back
    // typed edits never merge — undoing once returns to the first edit's value.
    expect(doc.undo.undoStackLength).toBe(baseline + 2);
    expect(opacity(doc, 'a')).toBe(0.2);
  });

  it('takes the same fan-out path for a single id', async () => {
    const { doc, wrapper } = await setup();

    const { result } = renderHook(() => useHarness(['a']), { wrapper });
    await act(async () => {
      result.current.edit('Set opacity', setOpacityIntent(0.2));
    });

    expect(opacity(doc, 'a')).toBe(0.2);
  });

  it('no-ops on an empty id list (never throws, never writes)', async () => {
    const { doc, wrapper } = await setup();
    const baseline = doc.undo.undoStackLength;

    const { result } = renderHook(() => useHarness([]), { wrapper });
    await act(async () => {
      result.current.edit('Set opacity', setOpacityIntent(0.4));
    });

    expect(doc.undo.undoStackLength).toBe(baseline);
  });

  it('creates no undo entry when the requested value already matches', async () => {
    const { doc, wrapper } = await setup();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useHarness(['a', 'b']), { wrapper });

    await act(async () => {
      result.current.edit('Set opacity', setOpacityIntent(1));
    });

    expect(doc.undo.undoStackLength).toBe(baseline);
  });

  it('commits no action for a gesture whose final value matches the document', async () => {
    const { doc, wrapper } = await setup();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useHarness(['a']), { wrapper });

    await act(async () => {
      result.current.gesture.begin();
      result.current.edit('Set opacity', setOpacityIntent(0.5));
      result.current.edit('Set opacity', setOpacityIntent(1));
      await result.current.gesture.commit('Set opacity');
    });

    expect(opacity(doc, 'a')).toBe(1);
    expect(doc.undo.undoStackLength).toBe(baseline);
  });

  it('a SCRUB (begin → edit×N → commit) previews on the overlay then collapses to ONE undo entry', async () => {
    const { doc, localScene, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const baseline = doc.undo.undoStackLength;
    const version = graph.getVersion();
    const { result } = renderHook(() => useHarness(['a', 'b']), { wrapper });

    act(() => {
      result.current.gesture.begin();
      for (const v of [0.9, 0.8, 0.7, 0.6]) {
        result.current.edit('Set opacity', setOpacityIntent(v));
      }
    });

    // Every id previews on the overlay; the committed graph is pristine — no
    // value change, no version bump, no undo entry.
    expect(opacity(doc, 'a')).toBe(1);
    expect(opacity(doc, 'b')).toBe(1);
    expect(graph.getVersion()).toBe(version);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(
      localScene.getEffectiveNode('a')!.components.appearance.opacity,
    ).toBe(0.6);
    expect(
      localScene.getEffectiveNode('b')!.components.appearance.opacity,
    ).toBe(0.6);

    await act(async () => {
      await result.current.gesture.commit('Set opacity');
    });

    // ONE entry carries the net final value on every id; the overlay is released.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Set opacity');
    expect(opacity(doc, 'a')).toBe(0.6);
    expect(opacity(doc, 'b')).toBe(0.6);
    expect(localScene.isOverridden('a')).toBe(false);

    act(() => doc.undo.undo());
    expect(opacity(doc, 'a')).toBe(1);
    expect(opacity(doc, 'b')).toBe(1);
  });

  it('a >500ms PAUSE mid-scrub still collapses to ONE undo entry', async () => {
    const { doc, wrapper } = await setup();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useHarness(['a', 'b']), { wrapper });

    act(() => {
      result.current.gesture.begin();
      result.current.edit('Set opacity', setOpacityIntent(0.8));
    });
    // Hold longer than the UndoManager's 500ms capture window (REAL time — the
    // previews touch no graph state, so there is nothing to coalesce anyway).
    await new Promise((r) => setTimeout(r, 600));
    act(() => {
      result.current.edit('Set opacity', setOpacityIntent(0.5));
    });
    await act(async () => {
      await result.current.gesture.commit('Set opacity');
    });

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(opacity(doc, 'a')).toBe(0.5);
    act(() => doc.undo.undo());
    expect(opacity(doc, 'a')).toBe(1);
  });

  it('cancel commits nothing and reverts the previews', async () => {
    const { doc, localScene, wrapper } = await setup();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useHarness(['a', 'b']), { wrapper });

    act(() => {
      result.current.gesture.begin();
      result.current.edit('Set opacity', setOpacityIntent(0.3));
    });
    expect(localScene.isOverridden('a')).toBe(true);

    act(() => {
      result.current.gesture.cancel();
    });

    expect(opacity(doc, 'a')).toBe(1);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(localScene.isOverridden('a')).toBe(false);
  });
});
