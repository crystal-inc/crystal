import { describe, it, expect } from 'vitest';
import { WorkspaceTesting } from '../src/testing';
import { AtomicError } from '../src/atomic/AtomicError';

describe('doc.atomic — integration', () => {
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

});
