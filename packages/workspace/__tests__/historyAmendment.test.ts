import { describe, expect, it, vi } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../src/testing';
import { WorkspaceActionRunner } from '../src/mutations';

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: id,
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

describe('history amendment receipts', () => {
  it('reuses one receipt capability for an exact history item', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'receipt-reused' });
    const page = doc.getPages()[0]!;
    const action = await new WorkspaceActionRunner(doc).run(
      'Create node',
      (mutation) => mutation.scene(page.id).addNode(rect('created')),
    );
    if (!action.ok) throw new Error('action failed');
    const first = doc.createHistoryReceipt(action.origin);
    const second = doc.createHistoryReceipt(action.origin);
    const firstRevert = vi.fn();
    const secondRevert = vi.fn();

    first.amend({ apply: () => {}, revert: firstRevert });
    second.amend({ apply: () => {}, revert: secondRevert });
    await doc.undo.undoAsync();

    expect(second).toBe(first);
    expect(firstRevert).toHaveBeenCalledOnce();
    expect(secondRevert).toHaveBeenCalledOnce();
    await doc.undo.redoAsync();

    expect(doc.createHistoryReceipt(action.origin)).toBe(first);
    await doc.destroy();
  });

  it('routes an amendment to its owning document capability', async () => {
    const owner = await WorkspaceTesting.open({ workspaceId: 'receipt-owner' });
    const other = await WorkspaceTesting.open({ workspaceId: 'receipt-other' });
    const ownerPage = owner.getPages()[0]!;
    const action = await new WorkspaceActionRunner(owner).run(
      'Create owner node',
      (mutation) => mutation.scene(ownerPage.id).addNode(rect('owner-node')),
    );
    if (!action.ok) throw new Error('action failed');
    const receipt = owner.createHistoryReceipt(action.origin);

    receipt.amend({
      apply: () =>
        ownerPage.sceneGraph.updateComponent('owner-node', 'transform', {
          x: 42,
        }),
      revert: () => {},
    });

    expect(ownerPage.sceneGraph.getNode('owner-node')?.components.transform.x).toBe(
      42,
    );
    expect(other.getPages()[0]!.sceneGraph.getNode('owner-node')).toBeUndefined();
    await owner.destroy();
    await other.destroy();
  });

  it('rejects amendment while the identified action is on the redo stack', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'receipt-redo' });
    const page = doc.getPages()[0]!;
    const action = await new WorkspaceActionRunner(doc).run(
      'Create node',
      (mutation) => mutation.scene(page.id).addNode(rect('created')),
    );
    if (!action.ok) throw new Error('action failed');
    const receipt = doc.createHistoryReceipt(action.origin);
    await doc.undo.undoAsync();
    const apply = vi.fn();

    expect(() => receipt.amend({ apply, revert: () => {} })).toThrow(
      'does not refer to an applied undo item',
    );
    expect(apply).not.toHaveBeenCalled();
    await doc.destroy();
  });

  it('rejects amendment after the identified item is trimmed from history', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'receipt-trimmed' });
    const page = doc.getPages()[0]!;
    const runner = new WorkspaceActionRunner(doc);
    const action = await runner.run('Create old node', (mutation) =>
      mutation.scene(page.id).addNode(rect('old')),
    );
    if (!action.ok) throw new Error('action failed');
    const receipt = doc.createHistoryReceipt(action.origin);
    for (let index = 0; index <= 100; index += 1) {
      await doc.atomic(`Later ${index}`, () =>
        page.sceneGraph.addNode(rect(`later-${index}`)),
      );
    }
    const apply = vi.fn();

    expect(() => receipt.amend({ apply, revert: () => {} })).toThrow(
      'does not refer to an applied undo item',
    );
    expect(apply).not.toHaveBeenCalled();
    await doc.destroy();
  });

  it('rejects an origin that produced more than one stack item', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'receipt-ambiguous' });
    const page = doc.getPages()[0]!;
    const action = await new WorkspaceActionRunner(doc).run(
      'Ambiguous action',
      (mutation) => {
        mutation.scene(page.id).addNode(rect('first'));
        doc.undo.stopCapturing();
        mutation.scene(page.id).addNode(rect('second'));
      },
    );
    if (!action.ok) throw new Error('action failed');

    expect(() => doc.createHistoryReceipt(action.origin)).toThrow(
      'Expected exactly one undo item',
    );
    await doc.destroy();
  });
});
