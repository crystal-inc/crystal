import { describe, it, expect } from 'vitest';
import { WorkspaceTesting } from '../src/testing';
import { AtomicError } from '../src/atomic/AtomicError';
import type { BaseNode } from '@repo/engine/nodes';

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'R',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

describe('doc.atomic — integration', () => {
  it('sync fn returns a Promise that resolves with fn return value', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'atomic-sync' });
    const page = doc.getPages()[0]!;
    const result = await doc.atomic('add', () => {
      page.sceneGraph.addNode(rect('n1'));
      return 'done';
    });
    expect(result).toBe('done');
    expect(page.sceneGraph.getNode('n1')).toBeDefined();
    expect(doc.undo.peekUndoLabel()).toBe('add');
    await doc.destroy();
  });

  it('async fn return value is awaited and one stack item is created', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'atomic-async' });
    const page = doc.getPages()[0]!;
    await doc.atomic('add-async', async () => {
      page.sceneGraph.addNode(rect('n1'));
      await Promise.resolve();
      page.sceneGraph.addNode(rect('n2'));
    });
    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('add-async');
    await doc.destroy();
  });

  it('rollback on throw reverts writes and surfaces AtomicError', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'atomic-rollback' });
    const page = doc.getPages()[0]!;
    await expect(
      doc.atomic('failing', async () => {
        page.sceneGraph.addNode(rect('n1'));
        throw new Error('boom');
      }),
    ).rejects.toBeInstanceOf(AtomicError);
    expect(page.sceneGraph.getNode('n1')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('runs deduplicated out-of-undo rollback callbacks in LIFO order', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'atomic-rollback-callback-order',
    });
    const order: string[] = [];
    const first = () => order.push('first');
    const second = () => order.push('second');

    await expect(
      doc.atomic('failing with callbacks', () => {
        doc.registerAtomicRollback(first);
        doc.registerAtomicRollback(second);
        doc.registerAtomicRollback(first);
        throw new Error('boom');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    expect(order).toEqual(['second', 'first']);
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('reentrant inner atomic is a no-op; outer label wins', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'atomic-reentrant',
    });
    const page = doc.getPages()[0]!;
    await doc.atomic('outer', async () => {
      page.sceneGraph.addNode(rect('n1'));
      await doc.atomic('inner', () => {
        page.sceneGraph.addNode(rect('n2'));
      });
      page.sceneGraph.addNode(rect('n3'));
    });
    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('outer');
    expect(page.sceneGraph.getNode('n1')).toBeDefined();
    expect(page.sceneGraph.getNode('n2')).toBeDefined();
    expect(page.sceneGraph.getNode('n3')).toBeDefined();
    await doc.destroy();
  });

  it('Promise.all([atomic("A"), atomic("B")]) produces two ordered atoms', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'atomic-parallel' });
    const page = doc.getPages()[0]!;
    await Promise.all([
      doc.atomic('A', async () => {
        page.sceneGraph.addNode(rect('a'));
      }),
      doc.atomic('B', async () => {
        page.sceneGraph.addNode(rect('b'));
      }),
    ]);
    expect(doc.undo.undoStackLength).toBe(2);
    await doc.destroy();
  });
});
