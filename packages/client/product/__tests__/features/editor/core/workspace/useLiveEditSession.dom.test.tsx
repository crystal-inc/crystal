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
import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import type { EditIntent } from '@repo/engine/operations';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { WorkspaceViewProvider } from '@/features/editor/core/workspace/collaboration/useWorkspacePresence';
import { getWorkspaceCollaboration } from '@/features/editor/core/workspace/collaboration/documentPresence';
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
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0];
  page.sceneGraph.addNode({
    ...createTestNode('rect', { appearance: { opacity: 1 } }),
    id: 'a',
  });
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

const previewOpacity = (value: number): EditIntent => ({
  kind: 'set-property',
  target: { kind: 'node', nodeId: 'a' },
  property: {
    kind: 'component-field',
    component: 'appearance',
    path: ['opacity'],
  },
  value,
});

describe('useLiveEditSession', () => {
  it('keeps simultaneous property previews and commits scoped to each document', async () => {
    const left = await setup();
    const right = await setup();
    const leftHook = renderHook(() => useLiveEditSession(), {
      wrapper: left.wrapper,
    });
    const rightHook = renderHook(() => useLiveEditSession(), {
      wrapper: right.wrapper,
    });
    act(() => {
      leftHook.result.current.begin();
      leftHook.result.current.preview([previewOpacity(0.3)]);
      rightHook.result.current.begin();
      rightHook.result.current.preview([previewOpacity(0.6)]);
    });
    expect(
      left.localScene.getEffectiveNode('a')?.components.appearance.opacity,
    ).toBe(0.3);
    expect(
      right.localScene.getEffectiveNode('a')?.components.appearance.opacity,
    ).toBe(0.6);
    await act(async () => leftHook.result.current.commit('Left opacity'));
    expect(opacity(left.doc)).toBe(0.3);
    expect(opacity(right.doc)).toBe(1);
    await act(async () => rightHook.result.current.commit('Right opacity'));
    expect(opacity(right.doc)).toBe(0.6);
    leftHook.unmount();
    rightHook.unmount();
    setCurrentDoc(null);
    await left.doc.destroy();
    await right.doc.destroy();
  });

  it('publishes only authored property edits and keeps two views independent', async () => {
    const { doc, localScene } = await setup();
    const main = getDocumentPresence(doc);
    const secondary = getDocumentPresence(doc, 'secondary');
    const secondaryScene = new LocalScene(graphOf(doc));
    setCurrentLocalScene(secondaryScene, secondary);
    const pageId = doc.getPages()[0]!.id;
    for (const presence of [main, secondary]) {
      presence.publishLocalViewState({
        pageId,
        cursor: null,
        selectedNodeIds: [],
      });
    }
    const wrapperFor = (viewId: string) =>
      function WorkspaceViewWrapper({ children }: { children: ReactNode }) {
        return (
          <WorkspaceDocProvider value={doc}>
            <WorkspaceViewProvider viewId={viewId}>
              {children}
            </WorkspaceViewProvider>
          </WorkspaceDocProvider>
        );
      };
    const first = renderHook(() => useOwnedLiveEditSession(), {
      wrapper: wrapperFor('main'),
    });
    const second = renderHook(() => useOwnedLiveEditSession(), {
      wrapper: wrapperFor('secondary'),
    });
    const privateOwner = localScene.forOwner(Symbol('private-plugin'));
    privateOwner.overrideNode('a', { transform: { x: 900 } });
    act(() => {
      first.result.current.begin();
      first.result.current.preview([previewOpacity(0.3)]);
      second.result.current.begin();
      second.result.current.preview([previewOpacity(0.6)]);
    });
    const views = getWorkspaceCollaboration(doc).getLocalState().views;
    const firstGesture = views.find((view) => view.viewId === 'main')?.gesture;
    const secondGesture = views.find(
      (view) => view.viewId === 'secondary',
    )?.gesture;
    expect(firstGesture?.id).toBeDefined();
    expect(secondGesture?.id).not.toBe(firstGesture?.id);
    expect(firstGesture?.overrides['a']).toMatchObject({
      appearance: { opacity: 0.3 },
    });
    expect(firstGesture?.overrides['a']).not.toHaveProperty('transform');
    act(() => setCurrentLocalScene(null, secondary));
    expect(secondaryScene.isEmpty()).toBe(true);
    expect(localScene.isOverridden('a')).toBe(true);
    expect(
      getWorkspaceCollaboration(doc)
        .getLocalState()
        .views.find((view) => view.viewId === 'secondary')?.gesture,
    ).toBeUndefined();
    first.unmount();
    second.unmount();
    privateOwner.clear();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('immediately releases only its captured inspector preview when edit authority becomes view-only', async () => {
    const { doc, localScene, wrapper } = await setup();
    const presence = getDocumentPresence(doc);
    presence.publishLocalViewState({
      pageId: doc.getPages()[0]!.id,
      cursor: null,
      selectedNodeIds: ['a'],
    });
    const authority = createWorkspaceEditAuthority({
      capabilities: { canView: true, canEdit: true },
      authorizationVersion: 'editable',
    });
    bindWorkspaceEditAuthority(doc, authority);
    const privateOwner = localScene.forOwner(Symbol('private-plugin'));
    privateOwner.overrideNode('a', { transform: { x: 900 } });
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    const beforeUndo = doc.undo.undoStackLength;
    const hook = renderHook(() => useOwnedLiveEditSession(), { wrapper });
    try {
      act(() => {
        hook.result.current.begin();
        hook.result.current.preview([previewOpacity(0.3)]);
      });
      expect(
        localScene.getEffectiveNode('a')?.components.appearance.opacity,
      ).toBe(0.3);
      expect(
        getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture,
      ).toBeDefined();
      act(() =>
        authority.update({
          capabilities: { canView: true, canEdit: false },
          authorizationVersion: 'view-only',
        }),
      );
      // No additional pointer/input event or component unmount is needed.
      expect(
        localScene.getEffectiveNode('a')?.components.appearance.opacity,
      ).toBe(1);
      expect(localScene.getEffectiveNode('a')?.components.transform.x).toBe(
        900,
      );
      expect(localScene.isEmpty()).toBe(false);
      expect(
        getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture,
      ).toBeUndefined();
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
      await act(async () => hook.result.current.commit('Retired opacity'));
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      hook.unmount();
      privateOwner.clear();
      setCurrentLocalScene(null, presence);
      setCurrentDoc(null);
      await doc.destroy();
    }
  });

  it.each(['view', 'authority'] as const)(
    'preserves frozen property settlement and private ownership when queued %s invalidation arrives',
    async (reason) => {
      const { doc, localScene, wrapper } = await setup();
      const presence = getDocumentPresence(doc);
      presence.publishLocalViewState({
        pageId: doc.getPages()[0]!.id,
        cursor: null,
        selectedNodeIds: ['a'],
      });
      const authority = createWorkspaceEditAuthority({
        capabilities: { canView: true, canEdit: true },
        authorizationVersion: 'editable',
      });
      bindWorkspaceEditAuthority(doc, authority);
      const privateOwner = localScene.forOwner(Symbol('private-plugin'));
      privateOwner.overrideNode('a', { transform: { x: 900 } });
      let unblock!: () => void;
      let started!: () => void;
      const blocker = new Promise<void>((resolve) => {
        unblock = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        started = resolve;
      });
      // Queue both top-level operations before the first callback enters. Calling
      // a second logical action from inside an active action is deliberately rejected.
      const ahead = doc.atomic('Earlier action', async () => {
        started();
        await blocker;
      });
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const beforeUndo = doc.undo.undoStackLength;
      const hook = renderHook(() => useOwnedLiveEditSession(), { wrapper });
      let committing: Promise<void> | undefined;
      try {
        act(() => {
          hook.result.current.begin();
          hook.result.current.preview([previewOpacity(0.3)]);
        });
        act(() => {
          committing = hook.result.current.commit('Frozen opacity');
        });
        await act(async () => {
          await entered;
        });
        act(() => {
          if (reason === 'authority')
            authority.update({
              capabilities: { canView: true, canEdit: false },
              authorizationVersion: 'view-only',
            });
          else presence.cancelLocalEdits();
        });
        expect(
          localScene.getEffectiveNode('a')?.components.appearance.opacity,
        ).toBe(0.3);
        expect(localScene.getEffectiveNode('a')?.components.transform.x).toBe(
          900,
        );
        expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
        expect(doc.undo.undoStackLength).toBe(beforeUndo);
        unblock();
        await act(async () => {
          const results = await Promise.allSettled([ahead, committing!]);
          if (reason === 'authority') {
            const result = results[1]!;
            expect(result.status).toBe('rejected');
            if (result.status !== 'rejected')
              throw new Error('A denied queued commit unexpectedly succeeded');
            expect(String(result.reason)).toContain('read only');
          } else {
            expect(results.map((result) => result.status)).toEqual([
              'fulfilled',
              'fulfilled',
            ]);
          }
        });
        expect(opacity(doc)).toBe(reason === 'authority' ? 1 : 0.3);
        expect(doc.undo.undoStackLength).toBe(
          beforeUndo + (reason === 'authority' ? 0 : 1),
        );
        if (reason === 'authority')
          expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
        expect(localScene.getEffectiveNode('a')?.components.transform.x).toBe(
          900,
        );
        expect(localScene.isEmpty()).toBe(false);
        privateOwner.clear();
        expect(localScene.isEmpty()).toBe(true);
      } finally {
        unblock();
        await Promise.allSettled([ahead, ...(committing ? [committing] : [])]);
        hook.unmount();
        privateOwner.clear();
        setCurrentLocalScene(null, presence);
        setCurrentDoc(null);
        await doc.destroy();
      }
    },
  );

  it('previews on the overlay leaving the committed graph pristine, then commits ONE entry', async () => {
    const { doc, localScene, wrapper } = await setup();
    const graph = graphOf(doc);
    const base = doc.undo.undoStackLength;
    const versionBefore = graph.getVersion();
    const { result } = renderHook(() => useLiveEditSession(), { wrapper });

    act(() => {
      result.current.begin();
      for (const v of [0.9, 0.8, 0.7, 0.6]) {
        result.current.preview([previewOpacity(v)]);
      }
    });

    // The committed graph is untouched: no value change, no version bump, no
    // undo entry — the previews live ONLY on the overlay.
    expect(opacity(doc)).toBe(1);
    expect(graph.getVersion()).toBe(versionBefore);
    expect(doc.undo.undoStackLength).toBe(base);
    expect(localScene.isOverridden('a')).toBe(true);
    expect(
      localScene.getEffectiveNode('a')!.components.appearance.opacity,
    ).toBe(0.6);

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
      result.current.preview([previewOpacity(0.8)]);
    });
    // Hold longer than the UndoManager's 500ms capture window, then preview
    // again. REAL time (lib0's clock captured Date.now at import, so fake timers
    // can't move it).
    await new Promise((r) => setTimeout(r, 600));
    act(() => {
      result.current.preview([previewOpacity(0.6)]);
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
      result.current.preview([previewOpacity(0.3)]);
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
      result.current.preview([previewOpacity(0.3)]);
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
        result.current.write('Opacity', [previewOpacity(v)], owner);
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
      result.current.preview([previewOpacity(0.3)], firstOwner);
      secondOwner = result.current.begin();
      result.current.preview([previewOpacity(0.6)], secondOwner);

      // The first input can unmount after the second input has taken ownership.
      // Its cleanup must not release the second input's overlay.
      result.current.cancel(firstOwner);
    });

    expect(localScene.isOverridden('a')).toBe(true);
    expect(
      localScene.getEffectiveNode('a')!.components.appearance.opacity,
    ).toBe(0.6);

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
      first.result.current.preview([previewOpacity(0.3)]);
      second.result.current.begin();
      second.result.current.preview([previewOpacity(0.6)]);
      first.unmount();
    });

    expect(
      localScene.getEffectiveNode('a')!.components.appearance.opacity,
    ).toBe(0.6);
    await act(async () => second.result.current.commit('Opacity'));
    expect(opacity(doc)).toBe(0.6);
  });

  it('a nested-node transform scrub previews and commits canonical local coordinates', async () => {
    const { doc, wrapper } = await setup();
    const graph = graphOf(doc);
    // Frame at world (200, 100); child at local (10, 20) → world (210, 120).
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
    const base = doc.undo.undoStackLength;

    const localTargetX = 55;
    const target: EditIntent = {
      kind: 'set-property',
      target: { kind: 'node', nodeId: 'c' },
      property: {
        kind: 'component-field',
        component: 'transform',
        path: ['x'],
      },
      value: localTargetX,
    };

    const { result } = renderHook(() => useLiveEditSession(), { wrapper });
    act(() => {
      result.current.begin();
      result.current.preview([target]);
    });
    // Committed graph is pristine during the preview.
    expect(graph.getNode('c')?.components.transform.x).toBe(10);

    await act(async () => {
      await result.current.commit('Move');
    });

    // Preview and commit share the same canonical local value.
    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(graph.getNode('c')?.components.transform.x).toBe(localTargetX);
    expect(graph.getNode('c')?.components.transform.y).toBe(20);
  });

  it('a canvas-background drag previews locally and commits only the user preference', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const before = useCanvasPreferencesStore.getState().background;
    const { result } = renderHook(
      () => useOwnedCanvasBackgroundLiveEditSession(),
      { wrapper },
    );

    const bgAt = (color: string) => ({ ...before, color });

    act(() => {
      result.current.begin();
      for (const c of ['#111111', '#222222', '#333333'])
        result.current.preview(bgAt(c));
    });

    expect(useCanvasPreferencesStore.getState().background).toEqual(before);
    expect(doc.undo.undoStackLength).toBe(base);

    await act(async () => {
      await result.current.commit();
    });

    expect(doc.undo.undoStackLength).toBe(base);
    expect(useCanvasPreferencesStore.getState().background.color).toBe(
      '#333333',
    );
  });

  it('cancel on a canvas-background scrub leaves the local preference unchanged', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const before = useCanvasPreferencesStore.getState().background;
    const { result } = renderHook(
      () => useOwnedCanvasBackgroundLiveEditSession(),
      { wrapper },
    );

    act(() => {
      result.current.begin();
      result.current.preview({ ...before, color: '#abcdef' });
      result.current.cancel();
    });

    expect(useCanvasPreferencesStore.getState().background).toEqual(before);
    expect(doc.undo.undoStackLength).toBe(base);
  });
});
