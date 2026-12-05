import { afterEach, describe, expect, it } from 'vitest';
import { setIdGenerator } from '@repo/shared';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets, type SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { openEditorDoc } from '../../../_editorDoc';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';

/**
 * A large duplicate is copied and written in slices that give the thread back
 * between them, and still lands as one batch would: the same document, one
 * undo step, the copies selected.
 */

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function seeded() {
  const editor = await openEditorDoc('dup-slices');
  cleanups.push(editor.cleanup);
  const { doc, graph } = editor;
  await doc.atomic('seed', () => {
    for (let f = 0; f < 3; f++) {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: f * 300, y: 0, width: 200, height: 200 },
        }),
        id: `f${f}`,
      });
      for (let r = 0; r < 6; r++)
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: r * 20, y: 10, width: 10, height: 10 },
            }),
            id: `f${f}r${r}`,
          },
          `f${f}`,
        );
    }
  });
  return { doc, graph };
}

function dump(graph: SceneGraph) {
  return [...graph.getAllNodes().values()]
    .map((node) => [
      node.id,
      node.parentId,
      node.name,
      [...graph.getChildIds(node.id)],
      JSON.stringify(node.components),
    ])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

async function duplicateAll(doc: WorkspaceDoc, budgetMs: number) {
  let n = 0;
  setIdGenerator(() => `copy-${++n}`);
  let yields = 0;
  let selected: unknown = null;
  const undoBefore = doc.undo.undoStackLength;
  const result = await duplicateNodes(
    { nodeIds: ['f2', 'f0', 'f1'] },
    undefined,
    (selection) => {
      selected = [...selection];
    },
    {
      budgetMs,
      yield: async () => {
        yields += 1;
      },
    },
  );
  return {
    result,
    yields,
    selected,
    entries: doc.undo.undoStackLength - undoBefore,
  };
}

describe('duplicateNodes in slices', () => {
  it('writes what one batch writes, as one undo step', async () => {
    const whole = await seeded();
    const wholeRun = await duplicateAll(whole.doc, 1e9);
    const wholeDump = dump(whole.graph);
    for (const fn of cleanups.splice(0)) fn();

    const sliced = await seeded();
    const slicedRun = await duplicateAll(sliced.doc, 0);

    expect(wholeRun.yields).toBe(0);
    expect(slicedRun.yields).toBeGreaterThan(3);
    expect(slicedRun.result).toEqual(wholeRun.result);
    expect(dump(sliced.graph)).toEqual(wholeDump);
    expect(slicedRun.selected).toEqual(
      nodeSceneTargets(
        slicedRun.result.ok ? slicedRun.result.data!.rootIds : [],
      ),
    );
    expect(slicedRun.entries).toBe(1);

    await sliced.doc.undo.undoAsync();
    expect(sliced.graph.getAllNodes().size).toBe(21);
  });

  it('copies the sources as they stand when one changed while it was prepared', async () => {
    const { doc, graph } = await seeded();
    await doc.atomic('set', () => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 0, y: 400, width: 200, height: 100 },
        }),
        id: 'set',
      });
      graph.updateComponent('set', 'componentSet', { defaultVariantId: 'v' });
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 10, y: 10, width: 50, height: 50 },
          }),
          id: 'v',
        },
        'set',
      );
      graph.updateComponent('v', 'componentVariant', { coordinates: {} });
    });
    let edited = false;
    const result = await duplicateNodes(
      { nodeIds: ['v', 'f0'] },
      undefined,
      undefined,
      {
        budgetMs: 0,
        yield: async () => {
          if (edited) return;
          edited = true;
          // The user drags the prepared variant out of its set.
          await doc.atomic('Move', () => graph.moveNode('v', null));
        },
      },
    );

    expect(edited).toBe(true);
    expect(result.ok).toBe(true);
    const copies = result.ok ? result.data!.rootIds : [];
    expect(copies).toHaveLength(2);
    // No longer a variant: copied as a layer, not as an instance of the set.
    const copy = copies.map((id) => graph.getNode(id)!);
    expect(copy.some((node) => node.components.instance)).toBe(false);
  });
});
