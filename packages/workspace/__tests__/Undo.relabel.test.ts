import { describe, expect, it } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../src/testing';

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'R',
    parentId: null,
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

describe('Undo.relabel', () => {
  it('names an exact entry after it was written, even once others sit above it', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'undo-relabel' });
    const page = doc.getPages()[0]!;
    await doc.atomic('Agent', () => page.sceneGraph.addNode(rect('a')));
    const entry = doc.undo.peekUndoEntry()!;
    await doc.atomic('Move', () => page.sceneGraph.addNode(rect('b')));

    expect(doc.undo.relabel(entry, 'Agent: insert Hero')).toBe(true);
    expect(doc.undo.peekUndoLabel()).toBe('Move');
    await doc.undo.undoAsync();
    expect(doc.undo.peekUndoLabel()).toBe('Agent: insert Hero');
    await doc.destroy();
  });

  it('refuses an entry that has left the undo stack', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'undo-relabel-gone',
    });
    const page = doc.getPages()[0]!;
    await doc.atomic('Agent', () => page.sceneGraph.addNode(rect('a')));
    const entry = doc.undo.peekUndoEntry()!;
    await doc.undo.undoAsync();

    expect(doc.undo.relabel(entry, 'Agent: insert Hero')).toBe(false);
    expect(doc.undo.peekRedoLabel()).toBe('Agent');
    await doc.destroy();
  });
});
