/**
 * `useLiveEditSession` is the product binding over domain-specific live-edit
 * projections. It is the batch-on-release write path
 * behind every property live-edit.
 *
 * The load-bearing invariant: a gesture NEVER writes the committed document while
 * in flight. `preview(target)` lands on the engine's `LocalScene` overlay (the
 * SAME instance both backends merge over the committed scene on read) — so the
 * committed SceneGraph stays pristine, its version never bumps, and no undo entry
 * appears until `commit`. On release the whole gesture lands as exactly ONE
 * atomic (one undo entry); `cancel` releases the overlay and commits nothing.
 * Because the boundary is the RELEASE (not the UndoManager's 500ms window), a
 * long pause mid-gesture can never split it — previews touch no graph state at
 * all, so there is nothing to coalesce.
 *
 * `run` is the transitional bridge (a discrete typed edit → one `doc.atomic`)
 * kept for the property hooks that switch to `preview`/`commit` in a later task.
 *
 * Asserts against the real graph, undo stack, and LocalScene overlay.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import type { NodeLiveEditIntent } from '@repo/renderer';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import {
  useLiveEditSession,
  useOwnedLiveEditSession,
  useOwnedCanvasBackgroundLiveEditSession,
} from '@/features/editor/core/workspace/useLiveEditSession';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';

import { createTestNode } from '@repo/engine/testing';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  localScene: LocalScene;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  page.sceneGraph.addNode({ ...createTestNode('rect', { appearance: { opacity: 1 } }), id: 'a' });
  attachSceneGraph(page.sceneGraph);
  setCurrentDoc(doc);
  // Publish a LocalScene bound to the active graph — the same handle production
  // publishes from the live engine (see `useCanvasEngine.wireAncillary`).
  const localScene = new LocalScene(page.sceneGraph);
  setCurrentLocalScene(localScene);
  doc.undo.stopCapturing();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, localScene, wrapper };
}

const graphOf = (doc: WorkspaceDoc) => doc.getPages()[0].sceneGraph;
const opacity = (doc: WorkspaceDoc) =>
  graphOf(doc).getNode('a')?.components.appearance.opacity;

/**
 * A full-appearance node override that changes only opacity. Reads the CURRENT
 * committed appearance — which, mid-gesture, is still the pristine value — so the
 * spread doubles as a check that previews never mutate the committed node.
 */
const previewOpacity = (doc: WorkspaceDoc, v: number): NodeLiveEditIntent => ({
  kind: 'node',
  id: 'a',
  patch: { appearance: { ...graphOf(doc).getNode('a')!.components.appearance, opacity: v } },
});

describe('useLiveEditSession', () => {
  it('previews on the overlay leaving the committed graph pristine, then commits ONE entry', async () => {
    const { doc, localScene, wrapper } = await setup();
    const graph = graphOf(doc);
    const base = doc.undo.undoStackLength;
    const versionBefore = graph.getVersion();
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });

    act(() => {
      result.current.begin();
      for (const v of [0.9, 0.8, 0.7, 0.6]) result.current.preview(previewOpacity(doc, v));
    });

    // The committed graph is untouched: no value change, no version bump, no
    // undo entry — the previews live ONLY on the overlay.
    expect(opacity(doc)).toBe(1);
    expect(graph.getVersion()).toBe(versionBefore);
    expect(doc.undo.undoStackLength).toBe(base);
    expect(localScene.isOverridden('a')).toBe(true);
    expect(localScene.getEffectiveNode('a')!.components.appearance.opacity).toBe(0.6);

    await act(async () => {
      await result.current.commit('Opacity');
    });

    // Now — and only now — the graph carries the net final value as ONE entry,
    // and the overlay is released.
    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Opacity');
    expect(opacity(doc)).toBe(0.6);
    expect(localScene.isOverridden('a')).toBe(false);

    act(() => doc.undo.undo());
    expect(opacity(doc)).toBe(1);
  });

  it('a >500ms PAUSE mid-gesture still commits ONE entry (previews touch no graph state)', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });

    act(() => {
      result.current.begin();
      result.current.preview(previewOpacity(doc, 0.8));
    });
    // Hold longer than the UndoManager's 500ms capture window, then preview
    // again. REAL time (lib0's clock captured Date.now at import, so fake timers
    // can't move it).
    await new Promise((r) => setTimeout(r, 600));
    act(() => {
      result.current.preview(previewOpacity(doc, 0.6));
    });
    await act(async () => {
      await result.current.commit('Opacity');
    });

    expect(doc.undo.undoStackLength).toBe(base + 1);
    act(() => doc.undo.undo());
    expect(opacity(doc)).toBe(1);
  });

  it('cancel releases the overlay and commits nothing — the committed graph never moved', async () => {
    const { doc, localScene, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });

    act(() => {
      result.current.begin();
      result.current.preview(previewOpacity(doc, 0.3));
    });
    expect(opacity(doc)).toBe(1);
    expect(localScene.isOverridden('a')).toBe(true);

    act(() => {
      result.current.cancel();
    });

    expect(opacity(doc)).toBe(1);
    expect(doc.undo.undoStackLength).toBe(base);
    expect(localScene.isOverridden('a')).toBe(false);
  });

  it('cancels and releases the old owner when the active page publishes a new LocalScene', async () => {
    const { doc, localScene, wrapper } = await setup();
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });
    act(() => {
      result.current.begin();
      result.current.preview(previewOpacity(doc, 0.3));
    });
    expect(localScene.isOverridden('a')).toBe(true);

    act(() => setCurrentLocalScene(new LocalScene(graphOf(doc))));

    expect(localScene.isOverridden('a')).toBe(false);
    expect(opacity(doc)).toBe(1);
  });

  it('stays inert when a scrub begins before LocalScene is published', async () => {
    const { doc, localScene, wrapper } = await setup();
    const graph = graphOf(doc);
    const base = doc.undo.undoStackLength;
    const versionBefore = graph.getVersion();
    setCurrentLocalScene(null);
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });

    await act(async () => {
      const owner = result.current.begin();
      for (const v of [0.9, 0.8, 0.7, 0.6]) {
        result.current.write('Opacity', [previewOpacity(doc, v)], owner);
      }
      await result.current.commit('Opacity', owner);
    });
    setCurrentLocalScene(localScene);

    expect(opacity(doc)).toBe(1);
    expect(graph.getVersion()).toBe(versionBefore);
    expect(doc.undo.undoStackLength).toBe(base);
  });

  it('ignores cleanup from a stale owner after a newer gesture supersedes it', async () => {
    const { doc, localScene, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });
    let firstOwner: ReturnType<typeof result.current.begin>;
    let secondOwner: ReturnType<typeof result.current.begin>;

    act(() => {
      firstOwner = result.current.begin();
      result.current.preview(previewOpacity(doc, 0.3), firstOwner);
      secondOwner = result.current.begin();
      result.current.preview(previewOpacity(doc, 0.6), secondOwner);

      // The first input can unmount after the second input has taken ownership.
      // Its cleanup must not release the second input's overlay.
      result.current.cancel(firstOwner);
    });

    expect(localScene.isOverridden('a')).toBe(true);
    expect(localScene.getEffectiveNode('a')!.components.appearance.opacity).toBe(0.6);

    await act(async () => {
      await result.current.commit('Opacity', secondOwner);
    });

    expect(opacity(doc)).toBe(0.6);
    expect(doc.undo.undoStackLength).toBe(base + 1);
  });

  it('owned hook cleanup cannot cancel a newer hook instance', async () => {
    const { doc, localScene, wrapper } = await setup();
    const first = renderHook(() => useOwnedLiveEditSession(), { wrapper });
    const second = renderHook(() => useOwnedLiveEditSession(), { wrapper });

    act(() => {
      first.result.current.begin();
      first.result.current.preview(previewOpacity(doc, 0.3));
      second.result.current.begin();
      second.result.current.preview(previewOpacity(doc, 0.6));
      first.unmount();
    });

    expect(localScene.getEffectiveNode('a')!.components.appearance.opacity).toBe(0.6);
    await act(async () => second.result.current.commit('Opacity'));
    expect(opacity(doc)).toBe(0.6);
  });

  it('a nested-node local-transform scrub previews and commits the identical local box', async () => {
    const { doc, wrapper } = await setup();
    const graph = graphOf(doc);
    // Frame at world (200, 100); child at local (10, 20) → world (210, 120).
    graph.addNode({ ...createNode('frame', { transform: { x: 200, y: 100, width: 400, height: 400 , rotation: 0 } }), id: 'f' });
    graph.addNode({ ...createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50 , rotation: 0 } }), id: 'c' }, 'f');
    doc.undo.stopCapturing();
    const base = doc.undo.undoStackLength;

    // Intent: move the child to LOCAL x = 55. The panel transport carries the
    // complete parent-local box unchanged through preview and commit.
    const localTargetX = 55;
    const target: NodeLiveEditIntent = {
      kind: 'node',
      id: 'c',
      patch: {
        transform: { x: localTargetX, y: 20, width: 50, height: 50, rotation: 0 },
      },
      transformSpace: 'local',
    };

    const { result } = renderHook(() => useLiveEditSession(), { wrapper });
    act(() => {
      result.current.begin('local-transform');
      result.current.preview(target);
    });
    expect(presenceProvider.getLocalPresence()?.kind).toBe('local-transform');
    expect(presenceProvider.getLocalPresence()?.overrides.get('c')?.transform).toEqual(
      target.patch.transform,
    );
    // Committed graph is pristine during the preview.
    expect(graph.getNode('c')?.components.transform.x).toBe(10);

    await act(async () => {
      await result.current.commit('Move');
    });

    // Commit writes the same parent-local component previewed above.
    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(graph.getNode('c')?.components.transform.x).toBe(localTargetX);
    expect(graph.getNode('c')?.components.transform.y).toBe(20);
  });

  it('rejects active and discrete writes that mix local and world transform spaces', async () => {
    const { doc, wrapper } = await setup();
    const graph = graphOf(doc);
    graph.addNode({ ...createTestNode('rect'), id: 'b' });
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;
    const a = graph.getNode('a')!.components.transform;
    const b = graph.getNode('b')!.components.transform;
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });
    const mixedIntents: readonly NodeLiveEditIntent[] = [
      {
        kind: 'node',
        id: 'a',
        patch: { transform: { ...a, x: 10 } },
        transformSpace: 'local',
      },
      {
        kind: 'node',
        id: 'b',
        patch: { transform: { ...b, x: 20 } },
        transformSpace: 'world',
      },
    ];

    const owner = result.current.begin('local-transform');
    expect(() => result.current.write('Mixed spaces', mixedIntents, owner))
      .toThrow(/transform space/i);
    expect(presenceProvider.getLocalPresence()).toBeNull();
    result.current.cancel(owner);

    expect(() => result.current.write('Mixed spaces', mixedIntents))
      .toThrow(/mixes transform spaces/i);

    expect(graph.getNode('a')?.components.transform).toEqual(a);
    expect(graph.getNode('b')?.components.transform).toEqual(b);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('validates the entire active batch against its transform space before any preview', async () => {
    const { doc, localScene, wrapper } = await setup();
    const graph = graphOf(doc);
    const original = graph.getNode('a')!.components.transform;
    const undoBefore = doc.undo.undoStackLength;
    const atomic = vi.spyOn(doc, 'atomic');
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });
    const owner = result.current.begin('local-transform');

    expect(() =>
      result.current.write(
        'Rejected batch',
        [
          previewOpacity(doc, 0.25),
          {
            kind: 'node',
            id: 'a',
            patch: { transform: { ...original, x: 99 } },
            transformSpace: 'world',
          },
        ],
        owner,
      ),
    ).toThrow(/transform space/i);

    expect(presenceProvider.getLocalPresence()).toBeNull();
    expect(localScene.isOverridden('a')).toBe(false);
    expect(opacity(doc)).toBe(1);

    await act(async () => {
      await result.current.commit('Rejected batch', owner);
    });

    expect(atomic).not.toHaveBeenCalled();
    expect(graph.getNode('a')?.components.transform).toEqual(original);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
    atomic.mockRestore();
  });

  it('treats an omitted transform space as world for a discrete nested-node write', async () => {
    const { doc, wrapper } = await setup();
    const graph = graphOf(doc);
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 200, y: 100, width: 400, height: 400, rotation: 0 },
      }),
      id: 'f',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 },
        }),
        id: 'c',
      },
      'f',
    );
    doc.undo.stopCapturing();
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });

    act(() => {
      result.current.write('World transform', [
        {
          kind: 'node',
          id: 'c',
          patch: {
            transform: { x: 255, y: 120, width: 50, height: 50, rotation: 0 },
          },
        },
      ]);
    });

    await vi.waitFor(() => {
      expect(graph.getNode('c')?.components.transform).toMatchObject({
        x: 55,
        y: 20,
      });
    });
  });

  it('a canvas-background drag previews locally and commits only the user preference', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const before = useCanvasPreferencesStore.getState().background;
    const { result } = renderHook(() => useOwnedCanvasBackgroundLiveEditSession(), { wrapper });

    const bgAt = (color: string) => ({ ...before, color });

    act(() => {
      result.current.begin();
      for (const c of ['#111111', '#222222', '#333333']) result.current.preview(bgAt(c));
    });

    expect(useCanvasPreferencesStore.getState().background).toEqual(before);
    expect(doc.undo.undoStackLength).toBe(base);

    await act(async () => {
      await result.current.commit();
    });

    expect(doc.undo.undoStackLength).toBe(base);
    expect(useCanvasPreferencesStore.getState().background.color).toBe('#333333');
  });

  it('cancel on a canvas-background scrub leaves the local preference unchanged', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const before = useCanvasPreferencesStore.getState().background;
    const { result } = renderHook(() => useOwnedCanvasBackgroundLiveEditSession(), { wrapper });

    act(() => {
      result.current.begin();
      result.current.preview({ ...before, color: '#abcdef' });
      result.current.cancel();
    });

    expect(useCanvasPreferencesStore.getState().background).toEqual(before);
    expect(doc.undo.undoStackLength).toBe(base);
  });

});
