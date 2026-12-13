import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import {
  MAX_NODE_NAME_LENGTH,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { encodeNativeSceneSnapshot } from '@repo/engine/serialization';
import { SceneGeometryProjection } from '@repo/renderer';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { convertNodeType } from '@/features/editor/core/operations/convertNodeType';
import { alignSelection } from '@/features/editor/core/operations/alignSelection';
import { distributeSelection } from '@/features/editor/core/operations/distributeSelection';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { unwrapContainer } from '@/features/editor/core/operations/unwrapContainer';
import { updateComponent } from '@/features/editor/core/operations/updateComponent';
import { updateNode } from '@/features/editor/core/operations/updateNode';
import { insertNode } from '@/features/editor/core/operations/insertNode';

import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTargets } from '@repo/engine/scene';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * First-principles integration tests for the product surface operations
 * (align / distribute / convert / duplicate / unwrap). The engine covers the
 * pure primitives (alignNodes, convertNodeType, …). These lock the product
 * ORCHESTRATION each op adds on top: the `doc.atomic` boundary (exactly ONE
 * undo entry), never-silent-on-degenerate-input, all-or-nothing atomicity,
 * and the selection side-effect. Each test boots a real in-memory
 * `WorkspaceDoc`, attaches the scene shim so writes land on the doc's actual
 * SceneGraph (undo-trackable), then asserts against the GRAPH: engine truth.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function setup(): Promise<{ doc: WorkspaceDoc; graph: SceneGraph }> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `ws-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detachScene = attachSceneGraph(page.sceneGraph);
  cleanups.push(() => {
    detachScene();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, graph: page.sceneGraph };
}

function rectAt(id: string, x: number, y: number, w = 10, h = 10): BaseNode {
  return {
    ...createNode('rect', {
      transform: { x, y, width: w, height: h, rotation: 0 },
    }),
    id,
  };
}

describe('updateComponent (plugin surface)', () => {
  it('keeps the canonical node lock on component and legacy node writes', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({
        ...createTestNode('rect', { appearance: { locked: true } }),
        id: 'locked',
        name: 'Original',
      });
    });
    const baseline = doc.undo.undoStackLength;

    const result = await updateComponent({
      nodeId: 'locked',
      key: 'transform',
      patch: { x: 40 },
    });

    expect(result.ok).toBe(false);
    expect(graph.getNode('locked')!.components.transform.x).toBe(0);
    expect(doc.undo.undoStackLength).toBe(baseline);

    const rename = await updateNode({
      nodeId: 'locked',
      patch: { name: 'Bypassed' },
    });
    expect(rename.ok).toBe(false);
    expect(graph.getNode('locked')!.name).toBe('Original');
    expect(graph.getNode('locked')!.components.transform.x).toBe(0);
    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});

describe('layer name limit (plugin surface)', () => {
  const tooLong = 'n'.repeat(MAX_NODE_NAME_LENGTH + 1);

  it.each([
    ['renaming a layer', 'update-node-failed'],
    ['inserting a layer', 'insert-failed'],
  ])('refuses %s past the limit and writes nothing', async (action, code) => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({ ...rectAt('card', 0, 0), name: 'Card' });
    });
    const roots = graph.getRootIds();

    const result =
      action === 'renaming a layer'
        ? await updateNode({ nodeId: 'card', patch: { name: tooLong } })
        : await insertNode({
            parentId: null,
            node: {
              type: 'rect',
              name: tooLong,
              components: {
                transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
              },
            } as never,
          });

    expect(result).toMatchObject({
      ok: false,
      error: {
        code,
        message: `name: at most ${MAX_NODE_NAME_LENGTH} characters`,
      },
    });
    expect(graph.getNode('card')!.name).toBe('Card');
    expect(graph.getRootIds()).toEqual(roots);
  });
});

// ─── convertNodeType: multi-node all-or-nothing atomicity ───────────────────

describe('convertNodeType (surface): atomicity', () => {
  it('converts every eligible frame in ONE undo entry', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({ ...createTestNode('frame'), id: 'f1' });
      graph.addNode({ ...createTestNode('frame'), id: 'f2' });
    });
    const baseline = doc.undo.undoStackLength;

    const res = await convertNodeType({
      nodeIds: ['f1', 'f2'],
      targetType: 'section',
    });

    expect(res.ok).toBe(true);
    expect(graph.getNode('f1')!.type).toBe('section');
    expect(graph.getNode('f2')!.type).toBe('section');
    // Exactly one labeled undo step for the whole multi-convert.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('all-or-nothing: if ANY conversion is parent-blocked, NONE convert', async () => {
    // f1 lives at root (frame→section legal). f2 is nested inside a plain
    // frame: section.allowedParentTypes = ['section'] rejects a frame parent,
    // so canConvertNodeType(f2 → section) is false. The op validates ALL ids
    // before mutating (it returns OperationResult, so a mid-loop failure would
    // NOT roll back the atomic), so f1 must ALSO stay a frame.
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({ ...createTestNode('frame'), id: 'f1' });
      graph.addNode({ ...createTestNode('frame'), id: 'outer' });
      graph.addNode({ ...createTestNode('frame'), id: 'f2' }, 'outer');
    });
    const baseline = doc.undo.undoStackLength;

    const res = await convertNodeType({
      nodeIds: ['f1', 'f2'],
      targetType: 'section',
    });

    expect(res.ok).toBe(false);
    // NEITHER node converted: partial conversion would leave a mixed state.
    expect(graph.getNode('f1')!.type).toBe('frame');
    expect(graph.getNode('f2')!.type).toBe('frame');
    // No undo entry for a rejected op (no mutation happened).
    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});

// ─── alignSelection: write-back + degenerate ────────────────────────────────

describe('alignSelection (surface)', () => {
  it('align-left moves all nodes to the min x in ONE undo entry', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode(rectAt('a', 0, 0));
      graph.addNode(rectAt('b', 40, 0));
      graph.addNode(rectAt('c', 90, 0));
    });
    const baseline = doc.undo.undoStackLength;

    const res = await alignSelection({
      nodeIds: ['a', 'b', 'c'],
      axis: 'horizontal',
      anchor: 'start',
    });

    expect(res.ok).toBe(true);
    expect(graph.getNode('a')!.components.transform.x).toBe(0);
    expect(graph.getNode('b')!.components.transform.x).toBe(0);
    expect(graph.getNode('c')!.components.transform.x).toBe(0);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('accepts empty and single-node align without moving anything', async () => {
    const { doc, graph } = await setup();
    const empty = await alignSelection({
      nodeIds: [],
      axis: 'vertical',
      anchor: 'end',
    });
    expect(empty.ok).toBe(true);
    expect(graph.getRootIds()).toEqual([]);
    await doc.atomic('seed', () => graph.addNode(rectAt('solo', 25, 25)));

    const res = await alignSelection({
      nodeIds: ['solo'],
      axis: 'horizontal',
      anchor: 'center',
    });

    expect(res.ok).toBe(true);
    // Centering one node against its own bbox leaves it exactly where it was.
    expect(graph.getNode('solo')!.components.transform.x).toBe(25);
  });
});

// ─── distributeSelection: degenerate (<3) vs real (≥3) ───────────────────────

describe('distributeSelection (surface)', () => {
  it('leaves two nodes untouched, then gives the interior of three one equal-gap receipt', async () => {
    const { doc, graph } = await setup();
    // A@0 (w10), B@30 (w10), C@100 (w10). span = 110, sizes = 30, gap = 40.
    // Interior cursor = 0 + 10 + 40 = 50 → B moves 30 → 50. A/C stay put.
    await doc.atomic('seed', () => {
      graph.addNode(rectAt('a', 0, 0));
      graph.addNode(rectAt('b', 30, 0));
    });
    const beforeTwo = doc.undo.undoStackLength;
    const two = await distributeSelection({
      nodeIds: ['a', 'b'],
      axis: 'horizontal',
    });
    expect(two.ok).toBe(true);
    expect(graph.getNode('a')!.components.transform.x).toBe(0);
    expect(graph.getNode('b')!.components.transform.x).toBe(30);
    expect(doc.undo.undoStackLength).toBe(beforeTwo);

    await doc.atomic('add third node', () =>
      graph.addNode(rectAt('c', 100, 0)),
    );
    const baseline = doc.undo.undoStackLength;

    const res = await distributeSelection({
      nodeIds: ['a', 'b', 'c'],
      axis: 'horizontal',
    });

    expect(res.ok).toBe(true);
    expect(graph.getNode('a')!.components.transform.x).toBe(0);
    expect(graph.getNode('b')!.components.transform.x).toBe(50);
    expect(graph.getNode('c')!.components.transform.x).toBe(100);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });
});

// ─── duplicateNodes: clone + selection + ONE undo ────────────────────────────

describe('duplicateNodes (surface)', () => {
  it('creates a clone, selects it, and produces ONE undo entry', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () =>
      graph.addNode({ ...createTestNode('rect'), id: 'orig' }),
    );
    const baseline = doc.undo.undoStackLength;

    const res = await duplicateNodes({ nodeIds: ['orig'] });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data!.rootIds).toHaveLength(1);
    const cloneId = res.data!.rootIds[0]!;
    expect(cloneId).not.toBe('orig');
    // Both the original and the clone exist.
    expect(graph.getNode('orig')).toBeDefined();
    expect(graph.getNode(cloneId)).toBeDefined();
    // Selection follows the clone (canonical duplicate UX).
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual([cloneId]);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('duplicates every requested root in ONE undo entry and selects every result', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({ ...createTestNode('rect'), id: 'a' });
      graph.addNode({ ...createTestNode('rect'), id: 'b' });
    });
    const baseline = doc.undo.undoStackLength;

    const res = await duplicateNodes({ nodeIds: ['a', 'b'] });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data!.rootIds).toHaveLength(2);
    for (const rootId of res.data!.rootIds) {
      expect(graph.getNode(rootId)).toBeDefined();
    }
    // Originals still present alongside their copies.
    expect(graph.getNode('a')).toBeDefined();
    expect(graph.getNode('b')).toBeDefined();
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(res.data!.rootIds);
    // ONE labeled undo entry for the whole multi-root duplicate.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('returns duplicate-failed without graph or selection mutation for a stale source', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () =>
      graph.addNode({ ...createTestNode('rect'), id: 'a' }),
    );
    useSelectionStore.getState().setSelection(nodeSceneTargets(['a']));
    const baseline = doc.undo.undoStackLength;
    const nodesBefore = graph.getAllNodes().size;

    const res = await duplicateNodes({ nodeIds: ['a', 'missing'] });

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('duplicate-failed');
    // No partial copy: the graph is exactly as it was.
    expect(graph.getAllNodes().size).toBe(nodesBefore);
    // Selection untouched by the rejected command.
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['a']);
    // No undo entry for a rejected op (no mutation happened).
    expect(doc.undo.undoStackLength).toBe(baseline);
  });

  it('returns duplicate-failed without graph or selection mutation when the source is invalidated between prepare and materialize', async () => {
    // Drives materialize's in-atomic preflight: prepare runs synchronously and
    // the action body is queued behind a microtask, so removing 'a' before
    // awaiting lands strictly between prepare and materialize.
    const { doc, graph } = await setup();
    await doc.atomic('seed', () =>
      graph.addNode({ ...createTestNode('rect'), id: 'a' }),
    );
    useSelectionStore.getState().setSelection(nodeSceneTargets(['a']));

    const resultPromise = duplicateNodes({ nodeIds: ['a'] });
    graph.removeNode('a');

    // Captured after the removal (its own undo entry) to isolate the duplicate.
    const baseline = doc.undo.undoStackLength;
    const nodesBefore = graph.getAllNodes().size;

    const res = await resultPromise;

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('duplicate-failed');
    // No partial copy: the graph is exactly as it was, minus the removal.
    expect(graph.getAllNodes().size).toBe(nodesBefore);
    // Selection untouched by the rejected command (still names the removed 'a').
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['a']);
    // No new undo entry: the preflight fails before any graph write.
    expect(doc.undo.undoStackLength).toBe(baseline);
  });

  /**
   * A duplicate into an auto-layout parent is one undo entry, and undoing it
   * restores the child set AND order (the parent renders in `sys:index` order).
   */
  it('one undo restores an auto-layout parent’s children and their order exactly', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({ ...createTestNode('frame'), id: 'al' });
      graph.updateComponent('al', 'children', {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          distribution: { mode: 'packed', gap: 10 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      });
      graph.addNode({ ...rectAt('c1', 0, 0) }, 'al');
      graph.addNode({ ...rectAt('c2', 20, 0) }, 'al');
      graph.addNode({ ...rectAt('c3', 40, 0) }, 'al');
    });

    const childrenBefore = [...graph.getChildIds('al')];
    expect(childrenBefore).toEqual(['c1', 'c2', 'c3']);
    const baseline = doc.undo.undoStackLength;

    const res = await duplicateNodes({ nodeIds: ['c2'] });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const copyId = res.data!.rootIds[0]!;
    // The copy joined the same flow, and the originals kept their order.
    expect(graph.getNode(copyId)!.parentId).toBe('al');
    const childrenAfter = [...graph.getChildIds('al')];
    expect(childrenAfter).toHaveLength(4);
    expect(childrenAfter.filter((id) => childrenBefore.includes(id))).toEqual(
      childrenBefore,
    );
    // ONE entry for the whole thing, which is what makes one Undo enough.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    doc.undo.undo();

    // EXACTLY as it was: same ids, same sequence, copy gone from the document.
    expect(graph.getChildIds('al')).toEqual(childrenBefore);
    expect(graph.getNode(copyId)).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(baseline);
  });

  it('reflows a current Hug parent in the same receipt and replays frozen bytes', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      const frame = {
        ...createTestNode('frame', {
          transform: { x: 0, y: 0, width: 40, height: 30, rotation: 0 },
          children: {
            clipContent: false,
            flexLayout: {
              mode: 'flex',
              direction: 'horizontal',
              sizing: { horizontal: 'hug', vertical: 'hug' },
              alignment: { horizontal: 'start', vertical: 'start' },
              distribution: { mode: 'packed', gap: 5 },
              wrap: false,
              counterAxis: { mode: 'auto' },
              stacking: 'last-on-top',
              padding: { top: 10, right: 10, bottom: 10, left: 10 },
              strokesIncludedInLayout: true,
            },
          },
        }),
        id: 'frame',
      };
      graph.addNode(frame);
      const original = rectAt('original', 10, 10, 20, 10);
      graph.addNode(
        {
          ...original,
          components: {
            ...original.components,
            layoutChild: {
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              participation: 'flow',
              bounds: { horizontal: {}, vertical: {} },
            },
          },
        },
        frame.id,
      );
    });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const before = JSON.stringify(encodeNativeSceneSnapshot(graph, ['frame']));
    const projection = vi.spyOn(SceneGeometryProjection.prototype, 'project');

    const result = await duplicateNodes({ nodeIds: ['original'] });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const duplicateId = result.data!.rootIds[0]!;
    expect(graph.getNode('frame')?.components.transform).toMatchObject({
      width: 65,
      height: 30,
    });
    expect(graph.getNode(duplicateId)?.components.transform).toMatchObject({
      x: 35,
      y: 10,
      width: 20,
      height: 10,
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    const after = JSON.stringify(encodeNativeSceneSnapshot(graph, ['frame']));

    await doc.undo.undoAsync();
    expect(JSON.stringify(encodeNativeSceneSnapshot(graph, ['frame']))).toBe(
      before,
    );
    await doc.undo.redoAsync();
    expect(JSON.stringify(encodeNativeSceneSnapshot(graph, ['frame']))).toBe(
      after,
    );
    expect(projection).toHaveBeenCalledTimes(1);
  });

  it('rolls back clone insertion when current geometry projection fails', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({ ...createTestNode('rect'), id: 'original' });
    });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    vi.spyOn(
      SceneGeometryProjection.prototype,
      'project',
    ).mockImplementationOnce(() => {
      throw new Error('projection failed');
    });

    const result = await duplicateNodes({ nodeIds: ['original'] });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'duplicate-failed' },
    });
    expect(graph.getAllNodes().size).toBe(1);
    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});

// ─── unwrapContainer: promote children + remove container + ONE undo ─────────

describe('unwrapContainer (surface)', () => {
  it('promotes children to the parent and removes the container in ONE undo entry', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({ ...createTestNode('frame'), id: 'F' });
      graph.addNode(rectAt('c1', 10, 10), 'F');
      graph.addNode(rectAt('c2', 20, 20), 'F');
    });
    const baseline = doc.undo.undoStackLength;

    const res = await unwrapContainer({ nodeIds: ['F'] });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // Container gone; children promoted to root.
    expect(graph.getNode('F')).toBeUndefined();
    expect(graph.getNode('c1')!.parentId).toBeNull();
    expect(graph.getNode('c2')!.parentId).toBeNull();
    expect(res.data!.childIds.sort()).toEqual(['c1', 'c2']);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('skips a non-unwrappable node silently (ok:true, node untouched)', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () =>
      graph.addNode({ ...createTestNode('rect'), id: 'r' }),
    );

    const res = await unwrapContainer({ nodeIds: ['r'] });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data!.childIds).toEqual([]);
    expect(graph.getNode('r')).toBeDefined(); // a rect is not unwrappable
  });
});
