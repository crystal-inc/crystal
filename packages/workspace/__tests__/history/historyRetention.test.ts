/**
 * What history keeps alive for a later undo is released once the action
 * leaves history, so a long session does not retain every deletion forever.
 */
import * as Y from 'yjs';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '../../src/testing';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { UNDO_STACK_LIMIT } from '../../src/undo/Undo';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

function nodeItem(doc: WorkspaceDoc, id: string): Y.Item {
  const nodes = doc.getPages()[0]!.yNodes as Y.Map<unknown>;
  return nodes._map.get(id)!;
}

describe('history retention', () => {
  it('keeps a deleted node restorable while its entry lives, and collects it once trimmed', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode({ ...createTestNode('rect'), id: 'doomed' });
    const item = nodeItem(doc, 'doomed');
    await doc.atomic('Delete', () => graph.removeNode('doomed'));
    expect(item.deleted).toBe(true);
    expect(item.content).toBeInstanceOf(Y.ContentType);

    await doc.undo.undoAsync();
    expect(graph.getNode('doomed')).toBeDefined();
    await doc.undo.redoAsync();
    expect(graph.getNode('doomed')).toBeUndefined();

    graph.addNode({ ...createTestNode('rect'), id: 'moving' });
    for (let index = 0; index <= UNDO_STACK_LIMIT; index += 1)
      await doc.atomic(`Move ${index}`, () =>
        graph.updateComponent('moving', 'transform', { x: index }),
      );
    // The delete's lineage has been trimmed: its content is collected.
    expect(item.content).not.toBeInstanceOf(Y.ContentType);
    expect(doc.undo.history.retainedCount).toBeLessThanOrEqual(1);
  });

  it('drops retentions with the history on clear()', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode({ ...createTestNode('rect'), id: 'doomed' });
    const item = nodeItem(doc, 'doomed');
    await doc.atomic('Delete', () => graph.removeNode('doomed'));
    expect(doc.undo.history.retainedCount).toBeGreaterThan(0);
    doc.undo.clear();
    expect(doc.undo.history.retainedCount).toBe(0);
    expect(item.content).not.toBeInstanceOf(Y.ContentType);
  });
});
