import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import { LocalMutationDeniedError } from '@repo/engine/scene';
import {
  WorkspaceDoc,
  inspectRawWorkspaceUpdateProtection,
  type UndoEvent,
} from '../../src';
import { WorkspaceTesting } from '../../src/testing';

async function openDoc(): Promise<WorkspaceDoc> {
  return WorkspaceTesting.open({
    workspaceId: `editing-session-${crypto.randomUUID()}`,
  });
}

/** The full document state, as bytes: any write into the Y.Doc moves it. */
function documentBytes(doc: WorkspaceDoc): Uint8Array {
  return Y.encodeStateAsUpdate(doc.ydoc);
}

describe('WorkspaceDoc editing session (local, history-carried)', () => {
  it('Enter editing gets its own undo entry without writing into the document', async () => {
    const doc = await openDoc();
    const before = documentBytes(doc);
    const changes: Array<string | null> = [];
    doc.subscribeEditingSessions(() =>
      changes.push(doc.getLocalEditingNodeId()),
    );

    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));

    expect(doc.getLocalEditingNodeId()).toBe('n1');
    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('Enter editing');
    expect(documentBytes(doc)).toEqual(before);
    expect(doc.ydoc.share.has('editingSessions')).toBe(false);

    await doc.undo.undoAsync();
    expect(doc.getLocalEditingNodeId()).toBeNull();
    expect(doc.undo.canUndo()).toBe(false);
    expect(doc.undo.peekRedoLabel()).toBe('Enter editing');

    await doc.undo.redoAsync();
    expect(doc.getLocalEditingNodeId()).toBe('n1');
    expect(doc.undo.peekUndoLabel()).toBe('Enter editing');
    expect(changes).toEqual(['n1', null, 'n1']);
    expect(documentBytes(doc)).toEqual(before);
    await doc.destroy();
  });

  it('interleaves with document entries in history order', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = createTestNode('rect');

    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));
    await doc.atomic('Add', () => graph.addNode(node));
    await doc.atomic('Exit editing', () => doc.setLocalEditingNodeId(null));
    expect(doc.undo.undoStackLength).toBe(3);

    await doc.undo.undoAsync(); // Exit editing
    expect(doc.getLocalEditingNodeId()).toBe('n1');
    expect(graph.getNode(node.id)).toBeDefined();
    await doc.undo.undoAsync(); // Add
    expect(doc.getLocalEditingNodeId()).toBe('n1');
    expect(graph.getNode(node.id)).toBeUndefined();
    await doc.undo.undoAsync(); // Enter editing
    expect(doc.getLocalEditingNodeId()).toBeNull();

    await doc.undo.redoAsync();
    expect(doc.getLocalEditingNodeId()).toBe('n1');
    await doc.undo.redoAsync();
    expect(graph.getNode(node.id)).toBeDefined();
    await doc.undo.redoAsync();
    expect(doc.getLocalEditingNodeId()).toBeNull();
    await doc.destroy();
  });

  it('shares ONE entry with document writes of the same action, in either order', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const target = createTestNode('rect');
    graph.addNode(target);
    await doc.atomic('Enter editing', () =>
      doc.setLocalEditingNodeId(target.id),
    );
    const depth = doc.undo.undoStackLength;

    // Editing change first, document write second ("Exit editing" + cleanup).
    await doc.atomic('Exit editing', () => {
      doc.setLocalEditingNodeId(null);
      graph.removeNode(target.id);
    });
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    await doc.undo.undoAsync();
    expect(graph.getNode(target.id)).toBeDefined();
    expect(doc.getLocalEditingNodeId()).toBe(target.id);

    // Document write first, editing change second.
    const other = createTestNode('rect');
    await doc.atomic('Create text', () => {
      graph.addNode(other);
      doc.setLocalEditingNodeId(other.id);
    });
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    await doc.undo.undoAsync();
    expect(graph.getNode(other.id)).toBeUndefined();
    expect(doc.getLocalEditingNodeId()).toBe(target.id);
    await doc.destroy();
  });

  it('reports the entry to stack-item listeners so sidecars can stamp and restore it', async () => {
    const doc = await openDoc();
    const added: UndoEvent[] = [];
    const popped: UndoEvent[] = [];
    doc.undo.on('stack-item-added', (event) => {
      event.stackItem.meta.set('stamp', added.length);
      added.push(event);
    });
    doc.undo.on('stack-item-popped', (event) => popped.push(event));

    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));
    expect(added).toHaveLength(1);
    expect(added[0]!.origin).toBe(doc);

    await doc.undo.undoAsync();
    expect(added).toHaveLength(2); // the redo counterpart
    expect(popped).toHaveLength(1);
    expect(popped[0]!.type).toBe('undo');
    expect(popped[0]!.stackItem.meta.get('stamp')).toBe(0);
    expect(popped[0]!.stackItem.meta.get('label')).toBe('Enter editing');
    await doc.destroy();
  });

  it('a silent change writes no history and wins over replaying an older entry', async () => {
    const doc = await openDoc();
    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));
    doc.setLocalEditingNodeIdSilently(null);
    expect(doc.undo.undoStackLength).toBe(1);

    // Undoing "Enter editing" must not resurrect or clear a later state.
    doc.setLocalEditingNodeIdSilently('n2');
    await doc.undo.undoAsync();
    expect(doc.getLocalEditingNodeId()).toBe('n2');
    await doc.destroy();
  });

  it('leaving ends the last step made while editing, in both directions', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = createTestNode('rect');
    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));
    await doc.atomic('Add', () => graph.addNode(node));

    await doc.leaveLocalEditing('n1');

    expect(doc.getLocalEditingNodeId()).toBeNull();
    expect(doc.undo.undoStackLength).toBe(2);
    expect(doc.undo.peekUndoLabel()).toBe('Add');

    await doc.undo.undoAsync();
    expect(graph.getNode(node.id)).toBeUndefined();
    expect(doc.getLocalEditingNodeId()).toBe('n1');

    await doc.undo.redoAsync();
    expect(graph.getNode(node.id)).toBeDefined();
    expect(doc.getLocalEditingNodeId()).toBeNull();
    await doc.destroy();
  });

  it('leaving a text an undo opened does not end a step made before it', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const [before, inside] = [createTestNode('rect'), createTestNode('rect')];
    await doc.atomic('Before', () => graph.addNode(before));
    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));
    await doc.atomic('Inside', () => graph.addNode(inside));
    await doc.leaveLocalEditing('n1');
    // Left in between, the entry is passed over and gone: redone, `Inside`
    // follows `Before` directly.
    await doc.undo.undoAsync();
    await doc.leaveLocalEditing('n1');
    await doc.undo.undoAsync();
    await doc.undo.redoAsync();
    await doc.undo.redoAsync();

    await doc.undo.undoAsync();
    expect(doc.getLocalEditingNodeId()).toBe('n1');
    await doc.leaveLocalEditing('n1');
    await doc.undo.undoAsync();

    expect(graph.getNode(before.id)).toBeUndefined();
    expect(doc.getLocalEditingNodeId()).toBeNull();
    await doc.destroy();
  });

  it('entering and leaving without a change leaves nothing to undo', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = createTestNode('rect');
    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));
    await doc.leaveLocalEditing('n1');
    expect(doc.undo.canUndo()).toBe(false);

    await doc.atomic('Add', () => graph.addNode(node));
    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));
    await doc.leaveLocalEditing('n1');
    expect(doc.undo.peekUndoLabel()).toBe('Add');

    await doc.undo.undoAsync();
    expect(graph.getNode(node.id)).toBeUndefined();
    expect(doc.getLocalEditingNodeId()).toBeNull();
    await doc.destroy();
  });

  it('leaving waits for the actions before it, keeps redo and spares a newer session', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = createTestNode('rect');
    void doc.atomic('Enter editing', async () => {
      await Promise.resolve();
      doc.setLocalEditingNodeId('n1');
    });
    await doc.leaveLocalEditing('n1');
    expect(doc.getLocalEditingNodeId()).toBeNull();

    await doc.atomic('Add', () => graph.addNode(node));
    await doc.undo.undoAsync();
    await doc.leaveLocalEditing('n1');
    expect(doc.undo.peekRedoLabel()).toBe('Add');

    await doc.atomic('Enter editing', () => doc.setLocalEditingNodeId('n1'));
    await doc.leaveLocalEditing('n1', () => false);
    await doc.leaveLocalEditing('n2');
    expect(doc.getLocalEditingNodeId()).toBe('n1');
    await doc.destroy();
  });

  it('asks whether leaving applies after the actions before it, whatever is edited', async () => {
    const doc = await openDoc();
    const seen: Array<string | null> = [];
    void doc.atomic('Slow', async () => {
      await Promise.resolve();
      doc.setLocalEditingNodeId('n2');
    });

    await doc.leaveLocalEditing('n1', () => {
      seen.push(doc.getLocalEditingNodeId());
      return true;
    });

    expect(seen).toEqual(['n2']);
    expect(doc.getLocalEditingNodeId()).toBe('n2');
    await doc.destroy();
  });

  it.each(
    (['yjs', 'compact'] as const).flatMap((backend) => [
      { backend, history: 'with steps under it' },
      { backend, history: 'as the oldest step' },
    ]),
  )(
    'redo brings the words back over the removal of an emptied text, $history ($backend)',
    async ({ backend, history }) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `editing-session-${crypto.randomUUID()}`,
        backend,
      });
      const graph = doc.getPages()[0]!.sceneGraph;
      const text = createTestNode('text');
      const words = () =>
        graph.getNode(text.id) && graph.textBodyFragment(text.id)?.toString();
      await doc.atomic('Create', () => graph.addNode(text));
      const empty = words();
      if (history === 'as the oldest step') doc.undo.clear();
      await doc.atomic('Type', () =>
        graph.editTextBody(text.id, (body) => body.setPlainText('words')),
      );
      const typed = words();
      expect(typed).toContain('words');
      await doc.undo.undoAsync();
      expect(words()).toBe(empty);

      const redoWhileRemoving: boolean[] = [];
      const off = doc.undo.on('stack-item-added', () =>
        redoWhileRemoving.push(doc.undo.canRedo()),
      );
      const remove = () =>
        doc.atomic('Exit editing', () => {
          doc.undo.keepRedo();
          graph.removeNode(text.id);
        });
      await remove();
      off();
      expect(words()).toBeUndefined();
      expect(redoWhileRemoving).toEqual([true]);

      // Taken back itself, it leaves redo as it was.
      await doc.undo.undoAsync();
      expect(words()).toBe(empty);
      expect(doc.undo.peekRedoLabel()).toBe('Type');
      await remove();

      await doc.undo.redoAsync();
      expect(words()).toBe(typed);
      expect(doc.undo.peekUndoLabel()).toBe('Type');
      expect(doc.undo.canRedo()).toBe(false);

      await doc.undo.undoAsync();
      expect(words()).toBe(empty);
      await doc.undo.redoAsync();
      expect(words()).toBe(typed);
      await doc.destroy();
    },
  );

  it('a rolled-back action restores the editing target with its document writes', async () => {
    const doc = await openDoc();
    await expect(
      doc.atomic('Enter editing', () => {
        doc.setLocalEditingNodeId('n1');
        throw new Error('boom');
      }),
    ).rejects.toThrow();
    expect(doc.getLocalEditingNodeId()).toBeNull();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('hydrates a legacy document that still carries the editingSessions root', async () => {
    const source = await openDoc();
    const legacy = new Y.Doc();
    Y.applyUpdate(legacy, documentBytes(source));
    legacy.getMap<string | null>('editingSessions').set('12345', 'stale-node');
    const update = Y.encodeStateAsUpdate(legacy);

    const doc = await WorkspaceDoc.createEphemeralFromSnapshot({
      workspaceId: source.id,
      update,
      revision: source.getRevision(),
    });
    expect(doc.getPages()).toHaveLength(source.getPages().length);
    // The legacy slot is ignored: this view is not editing anything.
    expect(doc.getLocalEditingNodeId()).toBeNull();

    // Raw-update protection still accepts the legacy root.
    const legacyWrite = new Y.Doc();
    legacyWrite.getMap<string | null>('editingSessions').set('1', null);
    expect(
      inspectRawWorkspaceUpdateProtection(
        doc,
        Y.encodeStateAsUpdate(legacyWrite),
      ),
    ).toEqual({ ok: true });

    await doc.destroy();
    await source.destroy();
  });
});

describe('WorkspaceDoc ownership seams', () => {
  it('plugin data writes go through the local mutation guard', async () => {
    const doc = await openDoc();
    const ok = doc.pluginData.writePrivate({
      targetId: 'n1',
      pluginId: 'plugin.a',
      key: 'k',
      value: 'v1',
    });
    expect(ok).toEqual({ ok: true, effect: 'set' });

    const uninstall = doc.installLocalMutationGuard(() => {
      throw new LocalMutationDeniedError('read only');
    });
    const before = documentBytes(doc);
    expect(() =>
      doc.pluginData.writePrivate({
        targetId: 'n1',
        pluginId: 'plugin.a',
        key: 'k',
        value: 'v2',
      }),
    ).toThrow(LocalMutationDeniedError);
    expect(() =>
      doc.pluginData.writePrivate({
        targetId: 'n1',
        pluginId: 'plugin.a',
        key: 'k',
        value: '',
      }),
    ).toThrow(LocalMutationDeniedError);
    expect(() => doc.pluginData.removeTarget('n1')).toThrow(
      LocalMutationDeniedError,
    );
    expect(documentBytes(doc)).toEqual(before);
    expect(doc.pluginData.readPrivate('n1', 'plugin.a', 'k')).toBe('v1');

    uninstall();
    expect(
      doc.pluginData.writePrivate({
        targetId: 'n1',
        pluginId: 'plugin.a',
        key: 'k',
        value: 'v2',
      }),
    ).toEqual({ ok: true, effect: 'set' });
    await doc.destroy();
  });

  it('reads stored workspace metadata and gives each instance its own id', async () => {
    const a = await WorkspaceTesting.open({
      workspaceId: 'meta-a',
      workspaceName: 'Alpha',
    });
    const b = await WorkspaceTesting.open({ workspaceId: 'meta-b' });
    expect(a.getWorkspaceMeta()).toEqual({
      workspaceId: 'meta-a',
      workspaceName: 'Alpha',
    });
    expect(a.instanceId).not.toBe(b.instanceId);
    await a.destroy();
    await b.destroy();
  });

  it('notifies destroy subscribers once, and not after unsubscribing', async () => {
    const doc = await openDoc();
    let calls = 0;
    let removedCalls = 0;
    doc.subscribeDestroyed(() => (calls += 1));
    doc.subscribeDestroyed(() => (removedCalls += 1))();
    await doc.destroy();
    expect(calls).toBe(1);
    expect(removedCalls).toBe(0);
  });
});
