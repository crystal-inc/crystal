/**
 * `doc.atomicLive(label, fn)` — the synchronous, undo-tracked, coalescing, LABELED
 * write path for live per-frame edits (property-panel scrubs, multi-select
 * fan-out). Asserts against the real graph + undo stack, never spies.
 *
 * The distinction from `doc.atomic` (async, one step per call) and a bare
 * `graph.batchUpdate` (unlabeled) is exactly what these cover: sync + coalescing
 * across calls + a label on the coalesced entry, plus the `stopCapturing`
 * boundary the app drives from `useUndoBoundary` (a pointerdown) to separate
 * distinct edits.
 */
import { describe, it, expect, vi } from 'vitest';
import { WorkspaceTesting } from '../src/testing';
import type { BaseNode } from '@repo/engine/nodes';

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: `w-${crypto.randomUUID()}` });
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode(rect('a'));
  // Close the seed's capture window so each test's first edit is a fresh entry.
  doc.undo.stopCapturing();
  return { doc, graph };
}

describe('doc.atomicLive', () => {
  it('writes synchronously (no await) and is undo-tracked + labeled', async () => {
    const { doc, graph } = await setup();
    const base = doc.undo.undoStackLength;

    doc.atomicLive('Opacity', () => graph.updateComponent('a', 'appearance', { opacity: 0.4 }));

    // Reading immediately after (no microtask) proves it was synchronous.
    expect(graph.getNode('a')?.components.appearance.opacity).toBe(0.4);
    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Opacity');
  });

  it('coalesces a same-label burst into ONE entry, keeping the label', async () => {
    const { doc, graph } = await setup();
    const base = doc.undo.undoStackLength;

    // A live scrub: many frames, same label, no stopCapturing between them.
    for (const v of [0.9, 0.8, 0.7]) {
      doc.atomicLive('Opacity', () => graph.updateComponent('a', 'appearance', { opacity: v }));
    }

    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Opacity');
    expect(graph.getNode('a')?.components.appearance.opacity).toBe(0.7);

    doc.undo.undo();
    expect(graph.getNode('a')?.components.appearance.opacity).toBe(1);
  });

  it('a stopCapturing boundary between two edits produces TWO labeled entries', async () => {
    const { doc, graph } = await setup();
    const base = doc.undo.undoStackLength;

    doc.atomicLive('X', () => graph.updateComponent('a', 'transform', { x: 10 }));
    doc.undo.stopCapturing(); // the interaction boundary (a pointerdown, in the app)
    doc.atomicLive('Width', () => graph.updateComponent('a', 'transform', { width: 200 }));

    expect(doc.undo.undoStackLength).toBe(base + 2);
    expect(doc.undo.peekUndoLabel()).toBe('Width');
    doc.undo.undo();
    expect(doc.undo.peekUndoLabel()).toBe('X');
  });

  it('WITHOUT a boundary, two distinct edits coalesce — the reason useUndoBoundary exists', async () => {
    const { doc, graph } = await setup();
    const base = doc.undo.undoStackLength;

    doc.atomicLive('X', () => graph.updateComponent('a', 'transform', { x: 10 }));
    doc.atomicLive('Width', () => graph.updateComponent('a', 'transform', { width: 200 }));

    // No stopCapturing between → merged into ONE entry, labeled by the FIRST.
    expect(doc.undo.undoStackLength).toBe(base + 1);
    expect(doc.undo.peekUndoLabel()).toBe('X');
  });

  it('no-ops (no stack item) when the body writes nothing', async () => {
    const { doc } = await setup();
    const base = doc.undo.undoStackLength;

    doc.atomicLive('Nothing', () => {
      /* no write */
    });

    expect(doc.undo.undoStackLength).toBe(base);
  });

  it('warns once when it runs while an atomic is in flight (the ActionQueue-bypass hazard)', async () => {
    const { doc, graph } = await setup();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await doc.atomic('Outer', () => {
      // A live edit landing inside an open atomic — unreachable in the app today,
      // but the guard must surface it for the future (AI streaming edits).
      doc.atomicLive('X', () => graph.updateComponent('a', 'transform', { x: 5 }));
    });

    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining('atomicLive() ran while an atomic is in flight'),
    );
    spy.mockRestore();
  });
});
