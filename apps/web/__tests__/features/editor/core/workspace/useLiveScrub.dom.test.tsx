/**
 * `useLiveScrub` is the batch-on-release write path behind every property scrub.
 *
 * - A typed edit (no scrub bracket) is one isolated `doc.atomic` — async, one
 *   undo entry.
 * - A scrub (`begin` → `run` per frame → `end`) previews via `ephemeralLive`
 *   (untracked, live on the graph) and commits the net final state as ONE
 *   `doc.atomic` on release.
 * - Because the boundary is the RELEASE (not the UndoManager's 500ms window), a
 *   long pause mid-scrub can never split the gesture into two entries — the flaw
 *   a time-coalescing path had.
 * - Escape (`cancel`) reverts every preview and commits nothing.
 *
 * Asserts against the real graph + undo stack.
 */
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useLiveScrub } from '@/features/editor/core/workspace/useLiveScrub';
import { createNode } from '@repo/engine/nodes';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  page.sceneGraph.addNode({ ...createNode('rect', { appearance: { opacity: 1 } }), id: 'a' });
  attachSceneGraph(page.sceneGraph);
  doc.undo.stopCapturing();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

const opacity = (doc: WorkspaceDoc) =>
  doc.getPages()[0].sceneGraph.getNode('a')?.components.appearance.opacity;

const setOpacity =
  (doc: WorkspaceDoc, v: number) =>
  () =>
    doc.getPages()[0].sceneGraph.updateComponent('a', 'appearance', { opacity: v });

describe('useLiveScrub', () => {
  it('a typed edit (no scrub) commits one isolated atomic entry', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const { result } = renderHook(() => useLiveScrub(), { wrapper });

    await act(async () => {
      result.current.run('Opacity', setOpacity(doc, 0.4), ['a']);
    });

    expect(opacity(doc)).toBe(0.4);
    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Opacity');
  });

  it('a scrub previews every frame off the stack and commits ONE entry on release', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const { result } = renderHook(() => useLiveScrub(), { wrapper });

    act(() => {
      result.current.begin();
      for (const v of [0.9, 0.8, 0.7, 0.6]) result.current.run('Opacity', setOpacity(doc, v), ['a']);
    });

    // Previews are live on the graph but NOT on the undo stack yet.
    expect(opacity(doc)).toBe(0.6);
    expect(doc.undo.undoStackLength).toBe(base);

    await act(async () => {
      result.current.end();
    });

    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Opacity');
    expect(opacity(doc)).toBe(0.6);

    act(() => doc.undo.undo());
    expect(opacity(doc)).toBe(1);
  });

  it('a >500ms PAUSE mid-scrub still commits ONE entry (batch-on-release, not time-coalescing)', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const { result } = renderHook(() => useLiveScrub(), { wrapper });

    act(() => {
      result.current.begin();
      result.current.run('Opacity', setOpacity(doc, 0.8), ['a']);
    });
    // The user holds the pointer still for over half a second — longer than the
    // UndoManager's 500ms capture window — then drags again. REAL time: lib0's
    // clock captured Date.now at import, so fake timers can't move it.
    await new Promise((r) => setTimeout(r, 600));
    act(() => {
      result.current.run('Opacity', setOpacity(doc, 0.6), ['a']);
    });
    await act(async () => {
      result.current.end();
    });

    // A time-coalescing path split this into TWO entries; batch-on-release stays
    // ONE, and a single undo returns to the pre-scrub value.
    expect(doc.undo.undoStackLength).toBe(base + 1);
    act(() => doc.undo.undo());
    expect(opacity(doc)).toBe(1);
  });

  it('Escape (cancel) reverts the previews and commits nothing', async () => {
    const { doc, wrapper } = await setup();
    const base = doc.undo.undoStackLength;
    const { result } = renderHook(() => useLiveScrub(), { wrapper });

    act(() => {
      result.current.begin();
      result.current.run('Opacity', setOpacity(doc, 0.3), ['a']);
    });
    expect(opacity(doc)).toBe(0.3);

    act(() => {
      result.current.cancel();
    });

    expect(opacity(doc)).toBe(1);
    expect(doc.undo.undoStackLength).toBe(base);
  });
});
