/**
 * `useUndoBoundary` closes the live-edit coalescing group on every pointerdown,
 * so two DISTINCT edits landing within the UndoManager's 500ms window become
 * separate, individually-labeled undo entries instead of merging into one.
 * Asserts against the real undo stack.
 */
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useUndoBoundary } from '@/features/editor/core/workspace/useUndoBoundary';
import { createNode } from '@repo/engine/nodes';

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode({ ...createNode('rect'), id: 'a' });
  doc.undo.stopCapturing();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, graph, wrapper };
}

describe('useUndoBoundary', () => {
  it('a pointerdown between two live edits splits them into TWO labeled undo entries', async () => {
    const { doc, graph, wrapper } = await setup();
    renderHook(() => useUndoBoundary(doc), { wrapper });
    const base = doc.undo.undoStackLength;

    act(() => {
      doc.atomicLive('X', () => graph.updateComponent('a', 'transform', { x: 10 }));
      window.dispatchEvent(new Event('pointerdown')); // a new interaction begins
      doc.atomicLive('Width', () => graph.updateComponent('a', 'transform', { width: 200 }));
    });

    expect(doc.undo.undoStackLength).toBe(base + 2);
    expect(doc.undo.peekUndoLabel()).toBe('Width');
  });

  it('a FOCUSIN (Tab to another field, no pointer) also splits the two edits', async () => {
    const { doc, graph, wrapper } = await setup();
    renderHook(() => useUndoBoundary(doc), { wrapper });
    const base = doc.undo.undoStackLength;

    act(() => {
      doc.atomicLive('X', () => graph.updateComponent('a', 'transform', { x: 10 }));
      window.dispatchEvent(new Event('focusin')); // keyboard field switch — a new interaction
      doc.atomicLive('Width', () => graph.updateComponent('a', 'transform', { width: 200 }));
    });

    expect(doc.undo.undoStackLength).toBe(base + 2);
    expect(doc.undo.peekUndoLabel()).toBe('Width');
  });

  it('WITHOUT a pointerdown the two edits coalesce into one (the boundary is what splits them)', async () => {
    const { doc, graph, wrapper } = await setup();
    renderHook(() => useUndoBoundary(doc), { wrapper });
    const base = doc.undo.undoStackLength;

    act(() => {
      doc.atomicLive('X', () => graph.updateComponent('a', 'transform', { x: 10 }));
      doc.atomicLive('Width', () => graph.updateComponent('a', 'transform', { width: 200 }));
    });

    expect(doc.undo.undoStackLength).toBe(base + 1);
  });
});
