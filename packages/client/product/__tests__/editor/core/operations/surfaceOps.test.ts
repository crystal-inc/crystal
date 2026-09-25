import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import { createNode, type BaseNode } from '@repo/engine/nodes';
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
 * SceneGraph (undo-trackable), then asserts against the GRAPH — engine truth.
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
  it('cannot bypass the canonical locked-node editing policy', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({
        ...createTestNode('rect', { appearance: { locked: true } }),
        id: 'locked',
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
  });

  it('cannot rename through the old node patch path when the node is locked', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode({
        ...createTestNode('rect', { appearance: { locked: true } }),
        id: 'locked',
        name: 'Original',
      });
    });
    const baseline = doc.undo.undoStackLength;

    const result = await updateNode({
      nodeId: 'locked',
      patch: { name: 'Bypassed' },
    });

    expect(result.ok).toBe(false);
    expect(graph.getNode('locked')!.name).toBe('Original');
    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});

// ─── convertNodeType — multi-node all-or-nothing atomicity ───────────────────

describe('convertNodeType (surface) — atomicity', () => {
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
    // frame — section.allowedParentTypes = ['section'] rejects a frame parent,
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
    // NEITHER node converted — partial conversion would leave a mixed state.
    expect(graph.getNode('f1')!.type).toBe('frame');
    expect(graph.getNode('f2')!.type).toBe('frame');
    // No undo entry for a rejected op (no mutation happened).
    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});

// ─── alignSelection — write-back + degenerate ────────────────────────────────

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

  it('single-node align is a positional no-op, still ok:true (never-silent-fail)', async () => {
    const { doc, graph } = await setup();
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

  it('empty selection → ok:true, no throw', async () => {
    await setup();
    const res = await alignSelection({
      nodeIds: [],
      axis: 'vertical',
      anchor: 'end',
    });
    expect(res.ok).toBe(true);
  });
});

// ─── distributeSelection — degenerate (<3) vs real (≥3) ───────────────────────

describe('distributeSelection (surface)', () => {
  it('three nodes → the interior node gets an equal gap; ONE undo entry', async () => {
    const { doc, graph } = await setup();
    // A@0 (w10), B@30 (w10), C@100 (w10). span = 110, sizes = 30, gap = 40.
    // Interior cursor = 0 + 10 + 40 = 50 → B moves 30 → 50. A/C stay put.
    await doc.atomic('seed', () => {
      graph.addNode(rectAt('a', 0, 0));
      graph.addNode(rectAt('b', 30, 0));
      graph.addNode(rectAt('c', 100, 0));
    });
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

  it('two nodes → no distribution (needs 3+), ok:true, positions untouched, no undo entry', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode(rectAt('a', 0, 0));
      graph.addNode(rectAt('b', 30, 0));
    });
    const baseline = doc.undo.undoStackLength;

    const res = await distributeSelection({
      nodeIds: ['a', 'b'],
      axis: 'horizontal',
    });

    expect(res.ok).toBe(true);
    expect(graph.getNode('a')!.components.transform.x).toBe(0);
    expect(graph.getNode('b')!.components.transform.x).toBe(30);
    // No writes happened (deltas empty) → no undo step for a degenerate no-op.
    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});

// ─── duplicateNodes — clone + selection + ONE undo ────────────────────────────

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
    await doc.atomic('seed', () => graph.addNode({ ...createTestNode('rect'), id: 'a' }));
    useSelectionStore.getState().setSelection(nodeSceneTargets(['a']));
    const baseline = doc.undo.undoStackLength;
    const nodesBefore = graph.getAllNodes().size;

    const res = await duplicateNodes({ nodeIds: ['a', 'missing'] });

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('duplicate-failed');
    // No partial copy — the graph is exactly as it was.
    expect(graph.getAllNodes().size).toBe(nodesBefore);
    // Selection untouched by the rejected command.
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['a']);
    // No undo entry for a rejected op (no mutation happened).
    expect(doc.undo.undoStackLength).toBe(baseline);
  });

  it('returns duplicate-failed without graph or selection mutation when the source is invalidated between prepare and materialize', async () => {
    // The test above ('a', 'missing') only pins the PREPARE-time half of the
    // all-or-nothing contract — prepareDuplicateForest itself rejects it
    // before runWorkspaceAction is ever called, so materialize's own
    // in-atomic preflight is never reached. This test drives THAT branch: a
    // source that is still present when prepare succeeds, then disappears
    // before materialize (queued inside the SAME 'Duplicate' action) runs.
    //
    // The race is real, not simulated: `duplicateNodes` calls
    // `prepareDuplicateForest` synchronously, then hands off to
    // `runWorkspaceAction`, whose actual atomic body (the one that calls
    // `materialize`) is queued through `ActionQueue.enqueue` — which always
    // defers execution via `Promise#then` (see
    // packages/workspace/src/atomic/ActionQueue.ts), never running its
    // callback synchronously even on an idle queue. So calling
    // `duplicateNodes(...)` WITHOUT awaiting it runs prepare (capturing 'a'
    // as present) all the way through registering the queued action, then
    // returns control to this test before that action's body has had a
    // chance to run. Removing 'a' on the very next line — still perfectly
    // synchronous, no microtask has fired yet — lands strictly between
    // prepare and materialize. This is the honest way to reach the
    // in-atomic path from the product surface; it does not stub
    // `materialize` or reach into forest internals.
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => graph.addNode({ ...createTestNode('rect'), id: 'a' }));
    useSelectionStore.getState().setSelection(nodeSceneTargets(['a']));

    const resultPromise = duplicateNodes({ nodeIds: ['a'] });
    graph.removeNode('a');

    // Captured AFTER the removal above (itself a tracked write with its own
    // stack item) so the assertion below isolates what the DUPLICATE command
    // contributes, not our own setup.
    const baseline = doc.undo.undoStackLength;
    const nodesBefore = graph.getAllNodes().size;

    const res = await resultPromise;

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('duplicate-failed');
    // No partial copy — the graph is exactly as it was (minus the removal
    // this test itself performed above).
    expect(graph.getAllNodes().size).toBe(nodesBefore);
    // Selection untouched by the rejected command (still names the
    // now-removed 'a' — the duplicate command never wrote a new selection).
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['a']);
    // No NEW undo entry from the duplicate command: materialize's preflight
    // fails before any graph write, so the opened 'Duplicate' action commits
    // zero Yjs writes and Y.UndoManager pushes nothing for it.
    expect(doc.undo.undoStackLength).toBe(baseline);
  });

  /**
   * UNDO PUTS AN AUTO-LAYOUT PARENT BACK EXACTLY.
   *
   * The canvas half of this — that an Option-drag of an auto-layout child
   * commits the merged preview order in exactly ONE labeled atomic — lives in
   * `@repo/renderer`'s `NodeDragInteraction` suite, which is where the gesture
   * is. That layer has no document and no undo stack by design: it reaches the
   * document only through `state.commit(label, fn)`.
   *
   * So the other half is asserted here, against a real `WorkspaceDoc`: a
   * duplicate into a flow parent is one entry, and undoing that one entry
   * restores the parent's child SET and their ORDER to exactly what they were.
   * Order matters on its own — an auto-layout parent renders its children in
   * `sys:index` order, so a restore that returned the right three ids in the
   * wrong sequence would be a visibly different frame.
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
    // ONE entry for the whole thing — which is what makes one Undo enough.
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

// ─── unwrapContainer — promote children + remove container + ONE undo ─────────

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
