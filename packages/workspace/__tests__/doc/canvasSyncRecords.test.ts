/**
 * The canvas-sync record store, and the one property it exists for: a record
 * lives OUTSIDE the undo scope.
 *
 * The tests below undo real design changes rather than inspecting where the
 * record is kept. Where it is kept is an implementation detail; that undoing a
 * rectangle's move leaves the record saying what it said is the contract.
 */

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import { canvasSyncRecordsFor, WorkspaceActionRunner, type WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

async function openDoc(): Promise<WorkspaceDoc> {
  return WorkspaceTesting.open({ workspaceId: `canvas-sync-records-${crypto.randomUUID()}` });
}

describe('canvas sync record store', () => {
  it('keeps a record through the undo of the design change it describes', async () => {
    const doc = await openDoc();
    const records = canvasSyncRecordsFor(doc);
    const runner = new WorkspaceActionRunner(doc);
    const pageId = doc.getPages()[0]!.id;
    const graph = doc.getPage(pageId)!.sceneGraph;

    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    await runner.run('Add', () => {
      graph.addNode(node, null, 0);
    });
    // The record as it stands once the node has been reported as delivered.
    records.write('page::figma', { isSynchronized: { figma: true }, syncedAt: 10 });

    await runner.run('Move', () => {
      graph.updateComponent(node.id, 'transform', { x: 40 });
    });
    // Delivered again, at a later moment.
    records.write('page::figma', { isSynchronized: { figma: true }, syncedAt: 20 });

    const before = records.read().get('page::figma');
    doc.undo.undo();

    expect(graph.getNode(node.id)?.components.transform.x).toBe(0);
    expect(records.read().get('page::figma')).toEqual(before);
    expect(records.read().get('page::figma')).toEqual({ isSynchronized: { figma: true }, syncedAt: 20 });

    await doc.destroy();
  });

  it('does not put a record write on the undo stack at all', async () => {
    const doc = await openDoc();
    const records = canvasSyncRecordsFor(doc);
    const runner = new WorkspaceActionRunner(doc);
    const pageId = doc.getPages()[0]!.id;
    const graph = doc.getPage(pageId)!.sceneGraph;

    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    await runner.run('Add', () => {
      graph.addNode(node, null, 0);
    });
    const depth = doc.undo.manager.undoStack.length;

    records.write('page::figma', { isSynchronized: { figma: false }, syncedAt: 1 });
    records.write('page::figma', { isSynchronized: { figma: true }, syncedAt: 2 });
    records.forget('page::figma');

    // Three writes, no new step to undo — otherwise the designer's next Cmd-Z
    // would spend itself on sync bookkeeping instead of their own edit.
    expect(doc.undo.manager.undoStack.length).toBe(depth);

    await doc.destroy();
  });

  it('reads back every record, and forgets exactly one', async () => {
    const doc = await openDoc();
    const records = canvasSyncRecordsFor(doc);

    records.write('page-a::figma', { pageKey: 'fig-1' });
    records.write('page-b::figma', { pageKey: 'fig-2' });
    expect([...records.read().keys()].sort()).toEqual(['page-a::figma', 'page-b::figma']);

    records.forget('page-a::figma');
    expect([...records.read().keys()]).toEqual(['page-b::figma']);
    expect(records.read().get('page-b::figma')).toEqual({ pageKey: 'fig-2' });

    await doc.destroy();
  });

  it('survives the document being torn down and reopened from its own update', async () => {
    const doc = await openDoc();
    canvasSyncRecordsFor(doc).write('page::figma', { pageKey: 'fig-1', syncedAt: 7 });
    const update = Y.encodeStateAsUpdate(doc.ydoc);
    await doc.destroy();

    const reopened = await WorkspaceTesting.openFromUpdate(
      { workspaceId: `canvas-sync-records-${crypto.randomUUID()}` },
      update,
    );
    expect(canvasSyncRecordsFor(reopened).read().get('page::figma')).toEqual({
      pageKey: 'fig-1',
      syncedAt: 7,
    });

    await reopened.destroy();
  });
});
