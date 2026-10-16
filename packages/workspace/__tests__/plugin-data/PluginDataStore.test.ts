import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '../../src/testing';
import { PluginDataSchemaError } from '../../src/plugin-data/PluginDataStore';
import * as Y from 'yjs';

describe('PluginDataStore', () => {
  it('does not start transactions when removed targets have no plugin data', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-empty-removal',
    });
    const store = doc.pluginData;
    const beforeTransaction = vi.fn();
    doc.ydoc.on('beforeTransaction', beforeTransaction);
    try {
      for (let i = 0; i < 500; i++) store.removeTarget(`missing-${i}`);
      expect(beforeTransaction).not.toHaveBeenCalled();
    } finally {
      doc.ydoc.off('beforeTransaction', beforeTransaction);
      await doc.destroy();
    }
  });

  it('removes a cohort of node-owned data in one publication and one undo step', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-bulk-removal',
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const nodes = Array.from({ length: 500 }, () => createTestNode('rect'));
    doc.ydoc.transact(() => {
      graph.batchUpdate(() => {
        for (const node of nodes) graph.addNode(node);
      });
      for (const node of nodes) {
        doc.pluginData.writePrivate({
          targetId: node.id,
          pluginId: 'plugin.a',
          key: 'state',
          value: node.id,
        });
      }
    });
    const listener = vi.fn();
    const unsubscribe = doc.pluginData.subscribe(listener);
    const sceneListener = vi.fn(() =>
      nodes.map((node) =>
        doc.pluginData.readPrivate(node.id, 'plugin.a', 'state'),
      ),
    );
    const unsubscribeScene = graph.subscribeAll(sceneListener);
    const before = doc.undo.undoStackLength;
    try {
      await doc.atomic('Delete nodes', () =>
        graph.batchUpdate(() => {
          for (const node of nodes) graph.removeNode(node.id);
        }),
      );
      expect(listener).toHaveBeenCalledOnce();
      expect(sceneListener).toHaveBeenCalledOnce();
      expect(sceneListener.mock.results[0]?.value).toEqual(nodes.map(() => ''));
      expect(graph.getAllNodes().size).toBe(0);
      expect(doc.undo.undoStackLength).toBe(before + 1);
      for (const node of nodes)
        expect(doc.pluginData.readPrivate(node.id, 'plugin.a', 'state')).toBe(
          '',
        );
      doc.undo.undo();
      expect(graph.getAllNodes().size).toBe(nodes.length);
      for (const node of nodes)
        expect(doc.pluginData.readPrivate(node.id, 'plugin.a', 'state')).toBe(
          node.id,
        );
      doc.undo.redo();
      expect(graph.getAllNodes().size).toBe(0);
      for (const node of nodes)
        expect(doc.pluginData.readPrivate(node.id, 'plugin.a', 'state')).toBe(
          '',
        );
    } finally {
      unsubscribe();
      unsubscribeScene();
      await doc.destroy();
    }
  });

  it('rejects missing or different plugin-data schema state without repairing persisted data', async () => {
    const source = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-invalid-source',
    });
    source.ydoc.getMap('pluginData').clear();
    const update = Y.encodeStateAsUpdate(source.ydoc);
    const diagnostic = await WorkspaceTesting.inspectUpdateGate({ workspaceId: 'plugin-data-invalid-open' }, update);

    expect(diagnostic.error).toBeInstanceOf(PluginDataSchemaError);
    expect(diagnostic.stateChanged).toBe(false);
    expect(diagnostic.afterFailure).toEqual(diagnostic.beforeGate);
    await source.destroy();
  });

  it('rejects malformed nested plugin data without repairing persisted data', async () => {
    const source = await WorkspaceTesting.open({ workspaceId: 'plugin-data-malformed-source' });
    const targets = source.ydoc.getMap('pluginData').get('targets') as Y.Map<Y.Map<unknown>>;
    const target = new Y.Map<unknown>();
    const privateScopes = new Y.Map<Y.Map<unknown>>();
    const entries = new Y.Map<unknown>();
    entries.set('state', 42);
    privateScopes.set('plugin.a', entries);
    target.set('private', privateScopes);
    targets.set('node', target);
    const update = Y.encodeStateAsUpdate(source.ydoc);

    const diagnostic = await WorkspaceTesting.inspectUpdateGate(
      { workspaceId: 'plugin-data-malformed-open' },
      update,
    );

    expect(diagnostic.error).toBeInstanceOf(PluginDataSchemaError);
    expect(diagnostic.stateChanged).toBe(false);
    expect(diagnostic.afterFailure).toEqual(diagnostic.beforeGate);
    await source.destroy();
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
    expect(doc.pluginData.readShared(node.id, 'com.example', 'state')).toBe('shared');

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

  it('rejects invalid writes without changing or notifying storage', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-validation',
    });
    const listener = vi.fn();
    const unsubscribe = doc.pluginData.subscribe(listener);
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
    unsubscribe();
  });

  it('participates in observer delivery and atomic undo/redo', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-undo',
    });
    const listener = vi.fn();
    doc.pluginData.subscribe(listener);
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
    expect(doc.pluginData.readPrivate('node', 'plugin.a', 'state')).toBe('saved');
    doc.undo.undo();
    expect(doc.pluginData.readPrivate('node', 'plugin.a', 'state')).toBe('');
    doc.undo.redo();
    expect(doc.pluginData.readPrivate('node', 'plugin.a', 'state')).toBe('saved');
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
    expect(doc.pluginData.readPrivate(node.id, 'plugin.a', 'state')).toBe('saved');
  });
});
