import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBehaviorEntry } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { openEditorDoc } from '@test/_editorDoc';
import { addBehaviorEntry } from '@/features/editor/core/operations/behavior/addBehaviorEntry';
import { updateBehaviorEntry } from '@/features/editor/core/operations/behavior/updateBehaviorEntry';
import { removeBehaviorEntry } from '@/features/editor/core/operations/behavior/removeBehaviorEntry';

let doc: WorkspaceDoc;
let graph: SceneGraph;
let cleanup: () => void;

beforeEach(async () => {
  ({ doc, graph, cleanup } = await openEditorDoc('behavior-ops'));
  graph.addNode({ ...createTestNode('rect'), id: 'r' });
  graph.addNode({ ...createTestNode('slice'), id: 'slice' });
  doc.undo.stopCapturing();
});

afterEach(() => cleanup());

const entriesOf = (id: string) =>
  graph.getNode(id)!.components.behavior?.entries ?? [];

describe('behavior operations', () => {
  it('adds an empty custom entry as one undo step labelled Edit behavior', async () => {
    const result = await addBehaviorEntry({ nodeId: 'r' });
    expect(result.ok).toBe(true);
    expect(graph.getNode('r')!.components.behavior!.entries).toMatchObject([
      { id: result.data!.entryId, kind: 'custom', title: '', enabled: true },
    ]);
    expect(doc.undo.peekUndoLabel()).toBe('Edit behavior');
    doc.undo.undo();
    expect(entriesOf('r')).toEqual([]);
  });

  it('updates and removes by entry id, each as one undo entry', async () => {
    const added = await addBehaviorEntry({ nodeId: 'r', kind: 'hover' });
    const entryId = added.data!.entryId;
    const before = doc.undo.undoStackLength;

    expect(
      await updateBehaviorEntry({
        nodeId: 'r',
        entryId,
        patch: { css: '&:hover { scale: 1.08 }' },
      }),
    ).toMatchObject({ ok: true });
    expect(entriesOf('r')).toMatchObject([
      { id: entryId, kind: 'hover', css: '&:hover { scale: 1.08 }' },
    ]);
    expect(doc.undo.undoStackLength).toBe(before + 1);

    expect(await removeBehaviorEntry({ nodeId: 'r', entryId })).toMatchObject({
      ok: true,
    });
    expect(entriesOf('r')).toEqual([]);
    expect(doc.undo.undoStackLength).toBe(before + 2);
    expect(doc.undo.peekUndoLabel()).toBe('Edit behavior');

    doc.undo.undo();
    expect(entriesOf('r')).toMatchObject([{ id: entryId }]);
  });

  it('reports an unknown entry and an invalid patch without writing', async () => {
    const added = await addBehaviorEntry({ nodeId: 'r' });
    const before = doc.undo.undoStackLength;
    expect(
      await updateBehaviorEntry({
        nodeId: 'r',
        entryId: 'missing',
        patch: { title: 'x' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'missing-entry' } });
    expect(
      await updateBehaviorEntry({
        nodeId: 'r',
        entryId: added.data!.entryId,
        patch: { title: 'x'.repeat(500) },
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid-behavior-entry' } });
    expect(
      await removeBehaviorEntry({ nodeId: 'r', entryId: 'missing' }),
    ).toMatchObject({ ok: false, error: { code: 'missing-entry' } });
    expect(await addBehaviorEntry({ nodeId: 'nope' })).toMatchObject({
      ok: false,
      error: { code: 'missing-node' },
    });
    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('removes a broken navigation only while its displayed target is still missing', async () => {
    const entry = createBehaviorEntry({
      kind: 'navigate',
      navigate: { frameId: 'target' },
    });
    graph.updateComponent('r', 'behavior', { entries: [entry] });
    const input = {
      nodeId: 'r',
      entryId: entry.id,
      expectedWarning: {
        kind: 'missing-navigate-target',
        frameId: 'target',
      } as const,
    };
    graph.addNode({ ...createTestNode('frame'), id: 'target' });
    const before = doc.undo.undoStackLength;
    expect(await removeBehaviorEntry(input)).toMatchObject({
      ok: false,
      error: { code: 'changed-warning' },
    });
    expect(entriesOf('r')).toMatchObject([{ id: entry.id }]);
    expect(doc.undo.undoStackLength).toBe(before);
    graph.removeNode('target');
    expect(await removeBehaviorEntry(input)).toMatchObject({ ok: true });
    expect(entriesOf('r')).toEqual([]);
  });

  it('refuses a slice with the engine decision and writes nothing', async () => {
    const result = await addBehaviorEntry({ nodeId: 'slice' });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'not-editable' },
    });
    expect(graph.getNode('slice')!.components).not.toHaveProperty('behavior');
  });
});
