import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '../../src/testing';
import { PluginDataSchemaError } from '../../src/plugin-data/PluginDataStore';
import * as Y from 'yjs';

describe('PluginDataStore', () => {
  it('rejects missing and malformed plugin-data state on independent cold opens', async () => {
    const source = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-invalid-source',
    });
    const pristine = Y.encodeStateAsUpdate(source.ydoc);
    await source.destroy();

    async function expectRejected(
      workspaceId: string,
      damage: (root: Y.Map<unknown>) => void,
      detail: string,
    ) {
      const fixture = new Y.Doc();
      try {
        Y.applyUpdate(fixture, pristine);
        damage(fixture.getMap('pluginData'));
        const diagnostic = await WorkspaceTesting.inspectUpdateGate(
          { workspaceId },
          Y.encodeStateAsUpdate(fixture),
        );
        expect(diagnostic.error).toBeInstanceOf(PluginDataSchemaError);
        expect(diagnostic.error).toMatchObject({ detail });
        expect(diagnostic.stateChanged).toBe(false);
        expect(diagnostic.stateVectorChanged).toBe(false);
        expect(diagnostic.afterFailure).toEqual(diagnostic.beforeGate);
      } finally {
        fixture.destroy();
      }
    }

    await expectRejected(
      'plugin-data-invalid-open',
      (root) => root.clear(),
      'unsupported version undefined',
    );
    await expectRejected(
      'plugin-data-malformed-open',
      (root) => {
        const targets = root.get('targets') as Y.Map<Y.Map<unknown>>;
        const target = new Y.Map<unknown>();
        const privateScopes = new Y.Map<Y.Map<unknown>>();
        const entries = new Y.Map<unknown>();
        entries.set('state', 42);
        privateScopes.set('plugin.a', entries);
        target.set('private', privateScopes);
        targets.set('node', target);
      },
      'private entry plugin.a/state for node must be a non-empty string',
    );
  });

  it('isolates private plugin identities and shared namespaces; empty value deletes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-isolation',
    });
    const node = createTestNode('rect');
    doc.getPages()[0]!.sceneGraph.addNode(node);

    expect(
      doc.pluginData.writePrivate({
        targetId: node.id,
        pluginId: 'plugin.a',
        key: 'state',
        value: 'A',
      }),
    ).toEqual({ ok: true, effect: 'set' });
    expect(
      doc.pluginData.writePrivate({
        targetId: node.id,
        pluginId: 'plugin.b',
        key: 'state',
        value: 'B',
      }),
    ).toEqual({ ok: true, effect: 'set' });
    expect(
      doc.pluginData.writeShared({
        targetId: node.id,
        namespace: 'com.example',
        key: 'state',
        value: 'shared',
      }),
    ).toEqual({ ok: true, effect: 'set' });
    expect(doc.pluginData.readPrivate(node.id, 'plugin.a', 'state')).toBe('A');
    expect(doc.pluginData.readPrivate(node.id, 'plugin.b', 'state')).toBe('B');
    expect(doc.pluginData.readShared(node.id, 'com.example', 'state')).toBe(
      'shared',
    );

    expect(
      doc.pluginData.writePrivate({
        targetId: node.id,
        pluginId: 'plugin.a',
        key: 'state',
        value: '',
      }),
    ).toEqual({ ok: true, effect: 'delete' });
    expect(doc.pluginData.readPrivate(node.id, 'plugin.a', 'state')).toBe('');
  });

  it('rejects writes silently and publishes accepted actions through Undo and Redo', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-validation-and-undo',
    });
    const listener = vi.fn();
    const unsubscribe = doc.pluginData.subscribe(listener);
    try {
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const result = doc.pluginData.writeShared({
        targetId: 'node',
        namespace: 'x',
        key: 'state',
        value: 'bad',
      });
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'InvalidNamespace' },
      });
      expect(listener).not.toHaveBeenCalled();
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);

      await doc.atomic('Plugin data', () => {
        expect(
          doc.pluginData.writePrivate({
            targetId: 'node',
            pluginId: 'plugin.a',
            key: 'state',
            value: 'saved',
          }).ok,
        ).toBe(true);
      });
      expect(listener).toHaveBeenCalled();
      expect(doc.pluginData.readPrivate('node', 'plugin.a', 'state')).toBe(
        'saved',
      );
      doc.undo.undo();
      expect(doc.pluginData.readPrivate('node', 'plugin.a', 'state')).toBe('');
      doc.undo.redo();
      expect(doc.pluginData.readPrivate('node', 'plugin.a', 'state')).toBe(
        'saved',
      );
    } finally {
      unsubscribe();
      await doc.destroy();
    }
  });

  it('cascades node-owned data with deletion and restores it with the same undo', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-cascade',
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = createTestNode('rect');
    graph.addNode(node);
    doc.pluginData.writePrivate({
      targetId: node.id,
      pluginId: 'plugin.a',
      key: 'state',
      value: 'saved',
    });
    const before = doc.undo.undoStackLength;

    await doc.atomic('Delete node', () => graph.removeNode(node.id));
    expect(graph.getNode(node.id)).toBeUndefined();
    expect(doc.pluginData.readPrivate(node.id, 'plugin.a', 'state')).toBe('');
    expect(doc.undo.undoStackLength).toBe(before + 1);

    doc.undo.undo();
    expect(graph.getNode(node.id)).toBeDefined();
    expect(doc.pluginData.readPrivate(node.id, 'plugin.a', 'state')).toBe(
      'saved',
    );
  });

  it('deletes thousands of nodes in one transaction (no per-node write for nodes without data)', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-mass-delete',
    });
    try {
      const graph = doc.getPages()[0]!.sceneGraph;
      const root = { ...createTestNode('frame'), id: 'root' };
      graph.batchUpdate(() => {
        graph.addNode(root);
        for (let index = 0; index < 5_000; index += 1)
          graph.addNode(
            { ...createTestNode('rect'), id: `child-${index}` },
            'root',
          );
      });
      doc.pluginData.writePrivate({
        targetId: 'child-7',
        pluginId: 'plugin.a',
        key: 'state',
        value: 'saved',
      });

      // Each removed node's hook used to open a transaction while Yjs was
      // still publishing this one; Yjs publishes those recursively, and a
      // few thousand of them overflowed the stack.
      await doc.atomic('Delete all', () => graph.removeNode('root'));

      expect(graph.getAllNodes().size).toBe(0);
      expect(doc.pluginData.readPrivate('child-7', 'plugin.a', 'state')).toBe(
        '',
      );
    } finally {
      await doc.destroy();
    }
  });
});
