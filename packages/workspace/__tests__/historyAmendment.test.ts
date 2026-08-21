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
  it('records an already-applied sidecar without applying it twice', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'receipt-applied' });
    const page = doc.getPages()[0]!;
    const action = await new WorkspaceActionRunner(doc).run(
      'Create node',
      (mutation) => mutation.scene(page.id).addNode(rect('created')),
    );
    if (!action.ok) throw new Error('action failed');
    const apply = vi.fn();
    const revert = vi.fn();

    doc.createHistoryReceipt(action.origin).recordApplied({ apply, revert });

    expect(apply).not.toHaveBeenCalled();
    await doc.undo.undoAsync();
    expect(revert).toHaveBeenCalledOnce();
    await doc.undo.redoAsync();
    expect(apply).toHaveBeenCalledOnce();
    await doc.destroy();
  });

  it('keeps the exact history action visible while amendment sidecars run', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'receipt-history-action',
    });
    const page = doc.getPages()[0]!;
    const action = await new WorkspaceActionRunner(doc).run(
      'Create node',
      (mutation) => mutation.scene(page.id).addNode(rect('created')),
    );
    if (!action.ok) throw new Error('action failed');
    const receipt = doc.createHistoryReceipt(action.origin);
    const observed: Array<'undo' | 'redo' | 'rollback' | null> = [];

    receipt.amend({
      apply: () => observed.push(doc.undo.activeHistoryAction),
      revert: () => observed.push(doc.undo.activeHistoryAction),
    });
    observed.length = 0;

    await doc.undo.undoAsync();
    expect(observed).toEqual(['undo']);
    expect(doc.undo.activeHistoryAction).toBeNull();

    observed.length = 0;
    await doc.undo.redoAsync();
    expect(observed).toEqual(['redo']);
    expect(doc.undo.activeHistoryAction).toBeNull();
    await doc.destroy();
  });

  it('keeps a throwing initial apply attached for later reversal', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'receipt-apply-error' });
    const page = doc.getPages()[0]!;
    const action = await new WorkspaceActionRunner(doc).run(
      'Create node',
      (mutation) => mutation.scene(page.id).addNode(rect('created')),
    );
    if (!action.ok) throw new Error('action failed');
    const receipt = doc.createHistoryReceipt(action.origin);
    const applyError = new Error('apply failed');
    const revert = vi.fn();

    expect(() =>
      receipt.amend({
        apply: () => {
          throw applyError;
        },
        revert,
      }),
    ).toThrow(applyError);
    await doc.undo.undoAsync();

    expect(revert).toHaveBeenCalledOnce();
    await doc.destroy();
  });

  it('finishes every amendment in order and reports the first undo/redo error', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'receipt-errors' });
    const page = doc.getPages()[0]!;
    const action = await new WorkspaceActionRunner(doc).run(
      'Create node',
      (mutation) => mutation.scene(page.id).addNode(rect('created')),
    );
    if (!action.ok) throw new Error('action failed');
    const receipt = doc.createHistoryReceipt(action.origin);
    const events: string[] = [];
    const firstUndoError = new Error('first undo error');
    const laterUndoError = new Error('later undo error');
    const firstRedoError = new Error('first redo error');
    const laterRedoError = new Error('later redo error');
    let throwOnHistory = false;

    receipt.amend({
      apply: () => events.push('apply-a'),
      revert: () => {
        events.push('revert-a');
        if (throwOnHistory) throw laterUndoError;
      },
    });
    receipt.amend({
      apply: () => {
        events.push('apply-b');
        if (throwOnHistory) throw firstRedoError;
      },
      revert: () => {
        events.push('revert-b');
        if (throwOnHistory) throw firstUndoError;
      },
    });
    receipt.amend({
      apply: () => {
        events.push('apply-c');
        if (throwOnHistory) throw laterRedoError;
      },
      revert: () => events.push('revert-c'),
    });
    events.length = 0;
    throwOnHistory = true;

    await expect(doc.undo.undoAsync()).rejects.toBe(firstUndoError);
    expect(events).toEqual(['revert-c', 'revert-b', 'revert-a']);
    expect(page.sceneGraph.getNode('created')).toBeUndefined();

    events.length = 0;
    await expect(doc.undo.redoAsync()).rejects.toBe(firstRedoError);
    expect(events).toEqual(['apply-a', 'apply-b', 'apply-c']);
    expect(page.sceneGraph.getNode('created')).toBeDefined();

    events.length = 0;
    throwOnHistory = false;
    await expect(doc.undo.undoAsync()).resolves.toBeUndefined();
    expect(events).toEqual(['revert-c', 'revert-b', 'revert-a']);
    await doc.destroy();
  });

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

    // The amendment folded into the action it identified, through the OWNER's
    // untracked channel — so one undo takes the whole creation away. Were it
    // routed as an ordinary tracked write instead, this undo would peel the
    // transform back to its original x and leave the node standing.
    await owner.undo.undoAsync();
    expect(ownerPage.sceneGraph.getNode('owner-node')).toBeUndefined();

    // …and none of it reached the other open document.
    expect(other.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(0);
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
