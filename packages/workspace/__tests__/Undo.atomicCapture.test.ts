import { afterAll, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../src/testing';

// lib0 captures Date.now when Yjs loads, so install the controlled clock before
// importing the document runtime instead of changing Date.now after import.
const clock = vi.hoisted(() => {
  let now = 1_700_000_000_000;
  const readTime = vi.spyOn(Date, 'now').mockImplementation(() => now);
  return {
    advance(milliseconds: number) {
      now += milliseconds;
    },
    restore() {
      readTime.mockRestore();
    },
  };
});

afterAll(() => clock.restore());

async function expectTypingBurstPolicy(
  doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>,
  nodeId: string,
): Promise<void> {
  const graph = doc.getPages()[0]!.sceneGraph;
  const before = graph.getNode(nodeId)!.components.transform.x;
  const entries = doc.undo.undoStackLength;
  graph.updateComponent(nodeId, 'transform', { x: 101 });
  clock.advance(100);
  graph.updateComponent(nodeId, 'transform', { x: 102 });
  expect(doc.undo.undoStackLength).toBe(entries + 1);
  clock.advance(501);
  graph.updateComponent(nodeId, 'transform', { x: 103 });
  expect(doc.undo.undoStackLength).toBe(entries + 2);
  await doc.undo.undoAsync();
  expect(graph.getNode(nodeId)?.components.transform.x).toBe(102);
  await doc.undo.undoAsync();
  expect(graph.getNode(nodeId)?.components.transform.x).toBe(before);
}

it('keeps a long multi-transaction action in one undo entry and separates its neighbors', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'undo-long-atomic-capture',
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  const node = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  });
  try {
    doc.ephemeralLive(() => graph.addNode(node));
    graph.updateComponent(node.id, 'transform', { x: 1 });

    await doc.atomic('Long action', async () => {
      graph.updateComponent(node.id, 'transform', { x: 2 });
      clock.advance(1_000);
      await Promise.resolve();
      graph.updateComponent(node.id, 'transform', { width: 20 });
      clock.advance(5_000);
      graph.updateComponent(node.id, 'transform', { y: 3 });
    });

    expect(doc.undo.undoStackLength).toBe(2);
    expect(doc.undo.peekUndoLabel()).toBe('Long action');

    await doc.atomic('Next action', () => {
      graph.updateComponent(node.id, 'transform', { x: 4 });
    });
    expect(doc.undo.undoStackLength).toBe(3);
    expect(doc.undo.peekUndoLabel()).toBe('Next action');

    await doc.undo.undoAsync();
    expect(graph.getNode(node.id)?.components.transform).toMatchObject({
      x: 2,
      y: 3,
      width: 20,
    });
    await doc.undo.undoAsync();
    expect(graph.getNode(node.id)?.components.transform).toMatchObject({
      x: 1,
      y: 0,
      width: 10,
    });
    await doc.undo.undoAsync();
    expect(graph.getNode(node.id)?.components.transform.x).toBe(0);

    await doc.undo.redoAsync();
    await doc.undo.redoAsync();
    expect(doc.undo.peekUndoLabel()).toBe('Long action');
    expect(graph.getNode(node.id)?.components.transform).toMatchObject({
      x: 2,
      y: 3,
      width: 20,
    });
    await doc.undo.redoAsync();
    expect(doc.undo.peekUndoLabel()).toBe('Next action');
    expect(graph.getNode(node.id)?.components.transform.x).toBe(4);
  } finally {
    await doc.destroy();
  }
});

it('restores the ordinary 500 ms typing policy after an atomic commit', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'undo-capture-commit-typing',
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  const node = createNode('rect');
  try {
    doc.ephemeralLive(() => graph.addNode(node));
    await doc.atomic('Committed action', () => {
      graph.updateComponent(node.id, 'transform', { x: 10 });
    });
    await expectTypingBurstPolicy(doc, node.id);
  } finally {
    await doc.destroy();
  }
});

it('restores prior redo and ordinary typing after a long action rolls back', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'undo-capture-rollback-typing',
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  const node = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  });
  try {
    doc.ephemeralLive(() => graph.addNode(node));
    await doc.atomic('Prior action', () => {
      graph.updateComponent(node.id, 'transform', { x: 10 });
    });
    await doc.undo.undoAsync();

    await expect(
      doc.atomic('Failed action', async () => {
        graph.updateComponent(node.id, 'transform', { x: 20 });
        clock.advance(1_000);
        await Promise.resolve();
        graph.updateComponent(node.id, 'transform', { width: 20 });
        throw new Error('Action failed');
      }),
    ).rejects.toThrow('Action failed');

    expect(doc.undo.undoStackLength).toBe(0);
    expect(doc.undo.peekRedoLabel()).toBe('Prior action');
    expect(graph.getNode(node.id)?.components.transform).toMatchObject({
      x: 0,
      width: 10,
    });
    await doc.undo.redoAsync();
    expect(graph.getNode(node.id)?.components.transform).toMatchObject({
      x: 10,
      width: 10,
    });
    await expectTypingBurstPolicy(doc, node.id);
  } finally {
    await doc.destroy();
  }
});

it('restores prior redo and ordinary typing when atomic open fails', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'undo-capture-open-failure',
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  const node = createNode('rect');
  try {
    doc.ephemeralLive(() => graph.addNode(node));
    await doc.atomic('Prior action', () => {
      graph.updateComponent(node.id, 'transform', { x: 10 });
    });
    await doc.undo.undoAsync();
    const trackOrigin = vi
      .spyOn(doc.undo.manager.trackedOrigins, 'add')
      .mockImplementationOnce(() => {
        throw new Error('Cannot track action origin');
      });
    try {
      await expect(doc.atomic('Cannot open', () => {})).rejects.toThrow(
        'Cannot track action origin',
      );
    } finally {
      trackOrigin.mockRestore();
    }

    expect(doc.undo.undoStackLength).toBe(0);
    expect(doc.undo.peekRedoLabel()).toBe('Prior action');
    await doc.undo.redoAsync();
    expect(graph.getNode(node.id)?.components.transform.x).toBe(10);
    await expectTypingBurstPolicy(doc, node.id);
  } finally {
    await doc.destroy();
  }
});

it('restores the manager capture policy when destroyed during an open scope', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'undo-capture-destroy',
  });
  const undo = doc.undo;
  const manager = undo.manager;
  try {
    undo.beginAtomicRedoScope();
    expect(manager.captureTimeout).toBe(Number.POSITIVE_INFINITY);
    await doc.destroy();
    expect(manager.captureTimeout).toBe(500);
    expect(undo.activeAtomicHistoryScope).toBeNull();
  } finally {
    await doc.destroy();
  }
});
