/**
 * `useLiveEditSession` is apps/web's binding over domain-specific live-edit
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
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { CANVAS_BACKGROUND_DOC_STATE_KEY, type NodeLiveEditIntent } from '@repo/renderer';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  useLiveEditSession,
  useOwnedLiveEditSession,
  useOwnedDocumentStateLiveEditSession,
} from '@/features/editor/core/workspace/useLiveEditSession';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  localScene: LocalScene;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  page.sceneGraph.addNode({ ...createNode('rect', { appearance: { opacity: 1 } }), id: 'a' });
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

  it('a nested-node transform scrub round-trips local→world→local to the correct committed x', async () => {
    // A transform override's x/y are WORLD-space (the presence render + commit
    // contract). The panel edits LOCAL x, so a transform patch adds the parent's
    // world offset; the commit's writeOverridesToGraph subtracts it again. This
    // round-trip must land the exact LOCAL value the panel intended, at depth.
    const { doc, wrapper } = await setup();
    const graph = graphOf(doc);
    // Frame at world (200, 100); child at local (10, 20) → world (210, 120).
    graph.addNode({ ...createNode('frame', { transform: { x: 200, y: 100, width: 400, height: 400 } }), id: 'f' });
    graph.addNode({ ...createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50 } }), id: 'c' }, 'f');
    doc.undo.stopCapturing();
    const base = doc.undo.undoStackLength;

    // Intent: move the child to LOCAL x = 55. The producer (mirroring useTransform)
    // converts local→world by adding the parent's world offset (200).
    const parentOffsetX = 200;
    const localTargetX = 55;
    const target: NodeLiveEditIntent = {
      kind: 'node',
      id: 'c',
      patch: {
        transform: { x: localTargetX + parentOffsetX, y: 20 + 100, width: 50, height: 50, rotation: 0 },
      },
    };

    const { result } = renderHook(() => useLiveEditSession(), { wrapper });
    act(() => {
      result.current.begin();
      result.current.preview(target);
    });
    // Committed graph is pristine during the preview.
    expect(graph.getNode('c')?.components.transform.x).toBe(10);

    await act(async () => {
      await result.current.commit('Move');
    });

    // Commit subtracted the parent world offset → the intended LOCAL x lands.
    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(graph.getNode('c')?.components.transform.x).toBe(localTargetX);
    expect(graph.getNode('c')?.components.transform.y).toBe(20);
  });

  it('a canvas-background docState drag leaves the doc pristine while scrubbing, then commits ONE undo entry (was per-frame spam)', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const before = doc.getCanvasBackground().color;
    const { result } = renderHook(() => useOwnedDocumentStateLiveEditSession(), { wrapper });

    // Mirror PageSection: each frame previews the pending background (current
    // pattern + new color) on the docState overlay — the committed doc is untouched.
    const bgAt = (color: string) => ({
      kind: 'docState' as const,
      key: CANVAS_BACKGROUND_DOC_STATE_KEY,
      value: { ...doc.getCanvasBackground(), color },
    });

    act(() => {
      result.current.begin();
      for (const c of ['#111111', '#222222', '#333333']) result.current.preview(bgAt(c));
    });

    // The whole scrub is invisible to the committed doc + undo stack — the
    // preview lives only on the keyed overlay (this is what killed the spam).
    expect(doc.getCanvasBackground().color).toBe(before);
    expect(doc.undo.undoStackLength).toBe(base);

    await act(async () => {
      await result.current.commit('Canvas background');
    });

    // Now — and only now — the net final color lands as exactly ONE undo entry,
    // routed through the provider's setCanvasBackground → the doc.
    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Canvas background');
    expect(doc.getCanvasBackground().color).toBe('#333333');

    act(() => doc.undo.undo());
    expect(doc.getCanvasBackground().color).toBe(before);
  });

  it('cancel on a canvas-background docState scrub commits nothing — the doc never moved', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const before = doc.getCanvasBackground().color;
    const { result } = renderHook(() => useOwnedDocumentStateLiveEditSession(), { wrapper });

    act(() => {
      result.current.begin();
      result.current.preview({
        kind: 'docState',
        key: CANVAS_BACKGROUND_DOC_STATE_KEY,
        value: { ...doc.getCanvasBackground(), color: '#abcdef' },
      });
      result.current.cancel();
    });

    expect(doc.getCanvasBackground().color).toBe(before);
    expect(doc.undo.undoStackLength).toBe(base);
  });

});
