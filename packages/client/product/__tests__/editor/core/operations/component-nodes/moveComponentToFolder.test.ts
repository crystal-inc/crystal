import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { moveComponentToFolder } from '@/features/editor/core/operations/component-nodes/moveComponentToFolder';
import { openEditorDoc } from '../../../../_editorDoc';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

describe('moveComponentToFolder', () => {
  it('renames the component into the folder, on its own page, as one undo step', async () => {
    const opened = await openEditorDoc('move-component');
    cleanup = opened.cleanup;
    const { doc } = opened;
    const other = doc.getPage(doc.addPage('Library'))!;
    const set = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'v', variantAxes: [] },
      }),
      name: 'Old/Button',
    };
    other.sceneGraph.addNode(set);
    const ref = { pageId: other.id, componentSetId: set.id };

    expect((await moveComponentToFolder(doc, ref, 'Forms/Controls')).ok).toBe(
      true,
    );
    expect(other.sceneGraph.getNode(set.id)!.name).toBe(
      'Forms/Controls/Button',
    );

    await moveComponentToFolder(doc, ref, '');
    expect(other.sceneGraph.getNode(set.id)!.name).toBe('Button');

    await doc.undo.undo();
    expect(other.sceneGraph.getNode(set.id)!.name).toBe(
      'Forms/Controls/Button',
    );
  });

  it('reports a component that is gone', async () => {
    const opened = await openEditorDoc('move-component-gone');
    cleanup = opened.cleanup;
    const result = await moveComponentToFolder(
      opened.doc,
      { pageId: opened.doc.getPages()[0]!.id, componentSetId: 'missing' },
      'X',
    );
    expect(result.ok).toBe(false);
  });
});
