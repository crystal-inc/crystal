import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import { readHierarchyPlacement } from '@repo/engine/scene';
import { WorkspaceTesting } from '../../src/testing';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';

afterEach(() => vi.restoreAllMocks());

async function seeded(): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const graph = doc.getPages()[0]!.sceneGraph;
  await doc.atomic('seed', () => {
    for (let f = 0; f < 4; f++) {
      graph.addNode({ ...createNode('frame', {}), id: `f${f}` });
      for (let r = 0; r < 5; r++) {
        graph.addNode(
          { ...createNode('frame', {}), id: `f${f}g${r}` },
          `f${f}`,
        );
        graph.addNode(
          { ...createNode('rect', {}), id: `f${f}g${r}r` },
          `f${f}g${r}`,
        );
      }
    }
    graph.reorderChildren('f0', ['f0g4', 'f0g0', 'f0g3', 'f0g1', 'f0g2']);
  });
  return doc;
}

/** Ids minted in order, so two duplicates of equal pages are comparable. */
function sequentialUuids(): void {
  let n = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(
    () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  );
}

function dump(doc: WorkspaceDoc, pageId: string) {
  const graph = doc.getPage(pageId)!.sceneGraph;
  return {
    name: doc.getPage(pageId)!.name,
    roots: [...graph.getRootIds()],
    nodes: [...graph.getAllNodes().values()]
      .map((node) => [
        node.id,
        node.parentId,
        node.name,
        [...graph.getChildIds(node.id)],
        JSON.stringify(node.components),
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  };
}

describe('duplicatePageInSlices', () => {
  it('copies what duplicatePage copies, as one undo step', async () => {
    const whole = await seeded();
    const source = whole.getPages()[0]!.id;
    sequentialUuids();
    const wholeId = await whole.atomic('Duplicate page', () =>
      whole.duplicatePage(source),
    );
    const wholeDump = dump(whole, wholeId);
    vi.restoreAllMocks();

    const sliced = await seeded();
    sequentialUuids();
    let yields = 0;
    const undoBefore = sliced.undo.undoStackLength;
    const slicedId = await sliced.atomic('Duplicate page', () =>
      sliced.duplicatePageInSlices(sliced.getPages()[0]!.id, {
        budgetMs: 0,
        yield: async () => {
          yields += 1;
        },
      }),
    );

    expect(slicedId).toBe(wholeId);
    expect(dump(sliced, slicedId)).toEqual(wholeDump);
    expect(wholeDump.nodes).toHaveLength(44);
    expect(yields).toBeGreaterThan(10);
    expect(sliced.undo.undoStackLength - undoBefore).toBe(1);

    await sliced.undo.undoAsync();
    expect(sliced.getPage(slicedId)).toBeUndefined();
    expect(sliced.getPages()).toHaveLength(1);
    await whole.destroy();
    await sliced.destroy();
  });

  it('copies the page as it was when it began, whatever moves between slices', async () => {
    const whole = await seeded();
    sequentialUuids();
    const wholeId = await whole.atomic('Duplicate page', () =>
      whole.duplicatePage(whole.getPages()[0]!.id),
    );
    const wholeDump = dump(whole, wholeId);
    vi.restoreAllMocks();

    const sliced = await seeded();
    const graph = sliced.getPages()[0]!.sceneGraph;
    sequentialUuids();
    let turns = 0;
    const slicedId = await sliced.atomic('Duplicate page', () =>
      sliced.duplicatePageInSlices(sliced.getPages()[0]!.id, {
        budgetMs: 0,
        yield: async () => {
          // Another writer reparents a node not copied yet.
          if (++turns === 1) graph.moveNode('f2g1', 'f0');
        },
      }),
    );
    expect(dump(sliced, slicedId)).toEqual(wholeDump);
    await whole.destroy();
    await sliced.destroy();
  });

  it('never points a copy at a parent it did not write', async () => {
    const doc = await seeded();
    const graph = doc.getPages()[0]!.sceneGraph;
    let turns = 0;
    const copyId = await doc.atomic('Duplicate page', () =>
      doc.duplicatePageInSlices(doc.getPages()[0]!.id, {
        budgetMs: 0,
        yield: async () => {
          // Another writer deletes a node not copied yet, leaving its
          // children (as a peer's concurrent delete can).
          if (++turns === 1) graph.removeNodeOnly('f3');
        },
      }),
    );
    const copy = doc.getPage(copyId)!.sceneGraph;
    expect(copy.getAllNodes().size).toBe(43);
    const yNodes = doc.ydoc
      .getMap<Y.Map<Y.Map<unknown>>>('pages')
      .get(copyId)!
      .get('nodes') as Y.Map<Y.Map<unknown>>;
    for (const node of copy.getAllNodes().values()) {
      const stored = readHierarchyPlacement(yNodes.get(node.id)!).parentId;
      if (stored !== null) expect(yNodes.has(stored as string)).toBe(true);
    }
    await doc.destroy();
  });

  it('stays one undo step when a yield outlasts the capture window', async () => {
    const doc = await seeded();
    const source = doc.getPages()[0]!.id;
    let clock = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const undoBefore = doc.undo.undoStackLength;
    const copyId = await doc.atomic('Duplicate page', () =>
      doc.duplicatePageInSlices(source, {
        budgetMs: 0,
        yield: async () => {
          clock += 2_000;
        },
      }),
    );
    expect(doc.undo.undoStackLength - undoBefore).toBe(1);
    await doc.undo.undoAsync();
    expect(doc.getPage(copyId)).toBeUndefined();
    expect(doc.getPages()).toHaveLength(1);
    await doc.destroy();
  });
});
