import { describe, expect, it } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';

function rect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: id,
    parentId,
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

async function started(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  const action = await new WorkspaceActionRunner(doc).run(
    'Import',
    (mutation) => mutation.scene(page.id).addNode(rect('placeholder')),
  );
  if (!action.ok) throw new Error('action failed');
  return { graph: page.sceneGraph, origin: action.origin };
}

const ids = (doc: WorkspaceDoc) =>
  [...doc.getPages()[0]!.sceneGraph.getAllNodes().keys()].sort();

describe('action continuation', () => {
  it('joins writes made after the action to its one undo step, around other actions', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const { graph, origin } = await started(doc);
    const continuation = doc.continueAction(origin);

    continuation.write(() => graph.addNode(rect('a')));
    // Another action meanwhile neither waits nor joins the continuation.
    await doc.atomic('Move', () =>
      graph.updateComponent('placeholder', 'transform', { x: 50 }),
    );
    continuation.write(() => {
      graph.addNode(rect('b'));
      graph.removeNode('placeholder');
    });
    expect(continuation.commit()).toBe(true);
    expect(ids(doc)).toEqual(['a', 'b']);

    // The move's target is gone: undo passes over it to the import.
    await doc.undo.undoAsync();
    expect(ids(doc)).toEqual([]);
    await doc.undo.redoAsync();
    expect(ids(doc)).toEqual(['a', 'b']);
    await doc.destroy();
  });

  it('writes as the action: authored geometry, not a derived change', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const { graph, origin } = await started(doc);
    const kinds: string[] = [];
    const stop = graph.subscribeAll(
      (_dirty, batch) => kinds.push(batch.source.kind),
      { causal: true },
    );
    const continuation = doc.continueAction(origin);
    continuation.write(() => graph.addNode(rect('a')));
    continuation.commit();
    stop();
    expect(kinds).toEqual(['local-authored']);
    await doc.destroy();
  });

  it('does not join an action undone meanwhile; what it wrote is the caller’s', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const { graph, origin } = await started(doc);
    const continuation = doc.continueAction(origin);
    continuation.write(() => graph.addNode(rect('a')));

    await doc.undo.undoAsync();
    expect(ids(doc)).toEqual(['a']);
    expect(continuation.isLive()).toBe(false);
    expect(continuation.commit()).toBe(false);

    // Redo brings back the action alone.
    doc.ephemeralLive(() => graph.removeNode('a'));
    await doc.undo.redoAsync();
    expect(ids(doc)).toEqual(['placeholder']);
    await doc.destroy();
  });

  it('discards without touching history', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const { graph, origin } = await started(doc);
    const continuation = doc.continueAction(origin);
    continuation.write(() => graph.addNode(rect('a')));
    continuation.discard();
    expect(() => continuation.write(() => {})).toThrow();
    await doc.undo.undoAsync();
    expect(ids(doc)).toEqual(['a']);
    await doc.destroy();
  });
});
