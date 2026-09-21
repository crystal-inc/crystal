import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '../../src/testing';
import { PluginDataSchemaError } from '../../src/plugin-data/PluginDataStore';
import * as Y from 'yjs';

describe('PluginDataStore', () => {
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

  it('cleans plugin data for a batch of removed nodes in one cleanup transaction', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'plugin-data-batched-cascade',
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    graph.batchUpdate(() => {
      graph.addNode(first);
      graph.addNode(second);
    });
    for (const node of [first, second]) {
      doc.pluginData.writePrivate({
        targetId: node.id,
        pluginId: 'plugin.a',
        key: 'state',
        value: 'saved',
      });
    }
    doc.undo.clear();

    const transactions = vi.fn();
    doc.ydoc.on('beforeTransaction', transactions);
    await doc.atomic('Delete nodes', () => {
      graph.batchUpdate(() => {
        graph.removeNode(first.id);
        graph.removeNode(second.id);
      });
    });
    doc.ydoc.off('beforeTransaction', transactions);

    expect(transactions).toHaveBeenCalledTimes(2);
    expect(doc.pluginData.readPrivate(first.id, 'plugin.a', 'state')).toBe('');
    expect(doc.pluginData.readPrivate(second.id, 'plugin.a', 'state')).toBe('');
    expect(doc.undo.undoStackLength).toBe(1);

    doc.undo.undo();
    expect(graph.getNode(first.id)).toBeDefined();
    expect(graph.getNode(second.id)).toBeDefined();
    expect(doc.pluginData.readPrivate(first.id, 'plugin.a', 'state')).toBe(
      'saved',
    );
    expect(doc.pluginData.readPrivate(second.id, 'plugin.a', 'state')).toBe(
      'saved',
    );
  });
});
