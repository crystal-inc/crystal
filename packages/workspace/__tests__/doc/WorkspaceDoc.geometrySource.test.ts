import { describe, expect, it } from 'vitest';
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
      doc.captureAuthoredGeometrySource({ local, origin });
    expect(capture(doc)?.()).toBe(true);
    expect(capture(doc, false)).toBeNull();
    expect(capture(foreign)).toBeNull();
    expect(capture({ kind: 'local', host: doc })).toBeNull();
    expect(capture({ kind: 'drag' })).toBeNull();
    expect(capture(undefined)).toBeNull();
    expect(capture(null)).toBeNull();
    expect(capture(doc.undo.manager)?.()).toBe(true);
    expect(capture(foreign.undo.manager)).toBeNull();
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
    const received: Array<{ origin: unknown; permit: (() => boolean) | null }> =
      [];
    const detach = graph.subscribeAll(
      (_dirty, batch) => {
        received.push({
          origin: batch.source.origin,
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
      expect(received.at(-1)?.origin).toBe(result.origin);
      expect(
        doc.captureAuthoredGeometrySource({
          local: true,
          origin: result.origin,
        }),
      ).toBeNull();
    }
    await doc.undo.undo();
    expect(received.at(-1)?.origin).toBe(doc.undo.manager);
    expect(received.at(-1)?.permit?.()).toBe(true);
    doc.ydoc.transact(
      () => graph.updateComponent(node.id, 'transform', { width: 125 }),
      ySyncPluginKey,
    );
    expect(received.at(-1)?.origin).toBe(ySyncPluginKey);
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
      doc.captureAuthoredGeometrySource({ local: true, origin: failedOrigin }),
    ).toBeNull();
    const context = new AtomicContext('Rollback', doc);
    context.open();
    context.rollback();
    expect(
      doc.captureAuthoredGeometrySource({
        local: true,
        origin: context.localOrigin,
      }),
    ).toBeNull();
    detach();
    await doc.destroy();
  });
});
