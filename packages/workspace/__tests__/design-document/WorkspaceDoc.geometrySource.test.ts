import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { ySyncPluginKey } from 'y-prosemirror';
import { WorkspaceTesting } from '../../src/testing';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { AtomicContext } from '../../src/atomic/AtomicContext';

describe('WorkspaceDoc geometry source identities', () => {
  it('recognizes only exact live local authored identities and rejects closed registrations', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const foreign = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const capture = (origin: unknown, local = true) =>
      doc.captureAuthoredGeometrySource(
        doc.classifyChangeSource({ local, origin }),
      );
    expect(capture(doc)?.()).toBe(true);
    expect(capture(doc, false)).toBeNull();
    expect(capture(foreign)).toBeNull();
    // A source another document classified grants nothing here, whatever its kind.
    expect(
      doc.captureAuthoredGeometrySource(
        foreign.classifyChangeSource({ local: true, origin: foreign }),
      ),
    ).toBeNull();
    expect(
      doc.captureAuthoredGeometrySource({ kind: 'local-authored' }),
    ).toBeNull();
    expect(capture({ kind: 'local', host: doc })).toBeNull();
    expect(capture({ kind: 'drag' })).toBeNull();
    expect(capture(undefined)).toBeNull();
    expect(capture(null)).toBeNull();
    expect(capture(doc.undo.history.origin)?.()).toBe(true);
    expect(capture(foreign.undo.history.origin)).toBeNull();
    expect(capture(ySyncPluginKey)?.()).toBe(true);
    const context = new AtomicContext('Authored', doc);
    expect(capture(context.localOrigin)).toBeNull();
    context.open();
    const permit = capture(context.localOrigin);
    expect(permit?.()).toBe(true);
    expect(capture({ ...context.localOrigin })).toBeNull();
    context.commit();
    expect(permit?.()).toBe(true);
    expect(capture(context.localOrigin)).toBeNull();
    const live = capture(doc);
    await doc.destroy();
    expect(live?.()).toBe(false);
    await foreign.destroy();
  });
  it('classifies actual action, Undo and PM graph transactions synchronously and cleans failure scopes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = createTestNode('rect');
    graph.addNode(node);
    const received: Array<{
      kind: string;
      permit: (() => boolean) | null;
    }> = [];
    const detach = graph.subscribeAll(
      (_dirty, batch) => {
        received.push({
          kind: batch.source.kind,
          permit: doc.captureAuthoredGeometrySource(batch.source),
        });
      },
      { causal: true },
    );
    const runner = new WorkspaceActionRunner(doc);
    const result = await runner.run('Resize', (_mutation, scope) => {
      doc.ydoc.transact(
        () => graph.updateComponent(node.id, 'transform', { width: 123 }),
        scope.origin,
      );
    });
    expect(result.ok).toBe(true);
    expect(received.at(-1)?.permit?.()).toBe(true);
    if (result.ok) {
      expect(received.at(-1)?.kind).toBe('local-authored');
      expect(
        doc.captureAuthoredGeometrySource(
          doc.classifyChangeSource({ local: true, origin: result.origin }),
        ),
      ).toBeNull();
    }
    await doc.undo.undo();
    expect(received.at(-1)?.kind).toBe('local-undo');
    expect(received.at(-1)?.permit?.()).toBe(true);
    doc.ydoc.transact(
      () => graph.updateComponent(node.id, 'transform', { width: 125 }),
      ySyncPluginKey,
    );
    expect(received.at(-1)?.kind).toBe('local-authored');
    expect(received.at(-1)?.permit?.()).toBe(true);
    let failedOrigin: unknown;
    const failure = await runner.run('Fail', (_mutation, scope) => {
      failedOrigin = scope.origin;
      doc.ydoc.transact(
        () => graph.updateComponent(node.id, 'transform', { width: 127 }),
        scope.origin,
      );
      throw new Error('Authored failure');
    });
    expect(failure.ok).toBe(false);
    expect(graph.getNode(node.id)?.components.transform.width).toBe(125);
    expect(
      doc.captureAuthoredGeometrySource(
        doc.classifyChangeSource({ local: true, origin: failedOrigin }),
      ),
    ).toBeNull();
    const context = new AtomicContext('Rollback', doc);
    context.open();
    context.rollback();
    expect(
      doc.captureAuthoredGeometrySource(
        doc.classifyChangeSource({ local: true, origin: context.localOrigin }),
      ),
    ).toBeNull();
    detach();
    await doc.destroy();
  });
  it('classifies derived, remote, bootstrap and agent transactions without granting authorship', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = createTestNode('rect');
    graph.addNode(node);
    const kinds: string[] = [];
    const permits: unknown[] = [];
    graph.subscribeAll(
      (_dirty, batch) => {
        kinds.push(batch.source.kind);
        permits.push(doc.captureAuthoredGeometrySource(batch.source));
      },
      { causal: true },
    );
    const width = (origin: unknown, value: number) =>
      doc.ydoc.transact(
        () => graph.updateComponent(node.id, 'transform', { width: value }),
        origin,
      );
    width({ kind: 'drag' }, 1);
    width({ kind: 'bootstrap' }, 2);
    width({ kind: 'agent', runId: 'r' }, 3);
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
    const vector = Y.encodeStateVector(doc.ydoc);
    peer.transact(() => {
      const pages = peer.getMap('pages');
      for (const [, page] of pages as Y.Map<Y.Map<unknown>>) {
        const nodes = page.get('nodes') as Y.Map<Y.Map<unknown>> | undefined;
        nodes?.get(node.id)?.set('transform:width', 4);
      }
    });
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer, vector), doc);
    // Agent writes arrive as updates, non-local, from a hosted run or the device agent.
    const agentWidth = (origin: unknown, value: number) => {
      const before = Y.encodeStateVector(peer);
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc, before));
      const sent = Y.encodeStateVector(doc.ydoc);
      peer.transact(() => {
        for (const [, page] of peer.getMap('pages') as Y.Map<Y.Map<unknown>>) {
          const nodes = page.get('nodes') as Y.Map<Y.Map<unknown>> | undefined;
          nodes?.get(node.id)?.set('transform:width', value);
        }
      });
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer, sent), origin);
    };
    agentWidth({ kind: 'agent', runId: 'r' }, 5);
    agentWidth({ kind: 'agent' }, 6);
    expect(kinds).toEqual([
      'local-derived',
      'bootstrap',
      'agent',
      'remote',
      'agent',
      'agent',
    ]);
    expect(permits).toEqual([null, null, null, null, null, null]);
    await doc.destroy();
  });
});
