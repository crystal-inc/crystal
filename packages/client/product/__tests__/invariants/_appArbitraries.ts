import { nodeSceneTarget, nodeSceneTargets } from '@repo/engine/scene';
/**
 * fast-check arbitraries and test harness for product invariant suites.
 *
 * Underscore-prefixed to stay out of Vitest's `__tests__/**\/*.test.ts`
 * discovery glob — mirrors `packages/engine/__tests__/scene/invariants/_arbitraries.ts`.
 *
 * Each suite needs two building blocks:
 *   - a real `SceneGraph` (in-memory engine variant, no Yjs needed) wired
 *     into `useSceneStore` so all `core/operations/*` functions run
 *     unchanged against a live store;
 *   - arbitraries that generate op sequences we care about (add/remove/
 *     move/select).
 */

import fc from 'fast-check';

import type { BaseNode } from '@repo/engine/nodes';
import { createTestComponentIndex } from '@repo/engine/testing';
import type { SceneGraph, WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSelectionPruning } from '@/features/editor/core/workspace/selectionPruning';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

// ---------------------------------------------------------------------------
// Store wiring
// ---------------------------------------------------------------------------
//
// `useSceneStore` exposes delegate methods that forward to `graph?.*`. The
// production bootstrap attaches a graph + subscribes to bump `version`.
// For invariant tests we attach a graph but skip the subscribe — each test
// reads `graph.getAllNodes()` directly, and the store's delegate methods
// still write to the graph.

let lastPruningUnsubscribe: (() => void) | null = null;

/**
 * Build a fresh workspace-backed `SceneGraph`, wire it into the scene store,
 * and attach the production selection-pruning hook. Mirrors what
 * `useBootstrapWorkspace` does so invariant tests exercise the same
 * removal → selection/hover/editing cleanup behaviour that production has.
 */
export function installFreshGraph(): SceneGraph {
  lastPruningUnsubscribe?.();
  const graph = WorkspaceTesting.createStandaloneSceneGraph();
  lastPruningUnsubscribe = attachSelectionPruning({
    pageId: 'page',
    sceneGraph: graph,
    components: createTestComponentIndex(graph),
  });
  useSceneStore.setState({
    graph,
    version: 0,
    structuralVersion: 0,
  });
  return graph;
}

/**
 * Open a fresh WorkspaceDoc-backed SceneGraph, wire it into the scene store,
 * and call setCurrentDoc so ops that use doc.atomic work correctly.
 * Use this in beforeEach for tests that call surface ops.
 */
export async function installFreshDoc(): Promise<{
  doc: WorkspaceDoc;
  graph: SceneGraph;
}> {
  lastPruningUnsubscribe?.();
  const doc = await WorkspaceTesting.open({
    workspaceId: `test-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  lastPruningUnsubscribe = attachSelectionPruning({
    pageId: page.id,
    sceneGraph: graph,
    components: doc.componentIndex,
  });
  useSceneStore.setState({
    graph,
    version: 0,
    structuralVersion: 0,
  });
  return { doc, graph };
}

export function resetSelection(): void {
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
    dropTargetFrameId: null,
    editingPathId: null,
  });
}

// ---------------------------------------------------------------------------
// Node factories
// ---------------------------------------------------------------------------

export function makeRect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: `Rect-${id}`,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

export function makeFrame(
  id: string,
  parentId: string | null = null,
): BaseNode {
  return {
    id,
    type: 'frame',
    name: `Frame-${id}`,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      children: { clipContent: false },
    },
  };
}

// ---------------------------------------------------------------------------
// Op model for random sequences (add, remove, move, select, deselect, clearSelection)
// ---------------------------------------------------------------------------

export type AppOp =
  | { kind: 'addRect'; id: string }
  | { kind: 'addFrame'; id: string }
  | { kind: 'remove'; targetHint: number }
  | { kind: 'move'; targetHint: number; parentHint: number | null }
  | { kind: 'select'; targetHint: number }
  | { kind: 'setSelection'; targetHints: number[] }
  | { kind: 'toggleSelect'; targetHint: number }
  | { kind: 'deselect'; targetHint: number }
  | { kind: 'clearSelection' }
  | { kind: 'setHovered'; targetHint: number | null }
  | { kind: 'setEditingPathId'; targetHint: number | null };

const appOpArb = fc.oneof(
  fc.record({
    kind: fc.constant('addRect' as const),
    id: fc.string({ minLength: 1, maxLength: 3 }).map((s) => `r-${s}`),
  }),
  fc.record({
    kind: fc.constant('addFrame' as const),
    id: fc.string({ minLength: 1, maxLength: 3 }).map((s) => `f-${s}`),
  }),
  fc.record({
    kind: fc.constant('remove' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
  }),
  fc.record({
    kind: fc.constant('move' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
    parentHint: fc.option(fc.integer({ min: 0, max: 10 }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('select' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
  }),
  fc.record({
    kind: fc.constant('setSelection' as const),
    targetHints: fc.array(fc.integer({ min: 0, max: 20 }), { maxLength: 4 }),
  }),
  fc.record({
    kind: fc.constant('toggleSelect' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
  }),
  fc.record({
    kind: fc.constant('deselect' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
  }),
  fc.record({ kind: fc.constant('clearSelection' as const) }),
  fc.record({
    kind: fc.constant('setHovered' as const),
    targetHint: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('setEditingPathId' as const),
    targetHint: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  }),
);

export function arbAppOpSequence(maxLen = 30): fc.Arbitrary<AppOp[]> {
  return fc.array(appOpArb, { maxLength: maxLen });
}

/**
 * Pick an id from a set by hint. Returns undefined when the set is empty so
 * callers can short-circuit gracefully.
 */
function pickLive(graph: SceneGraph, hint: number): string | undefined {
  const ids = [...graph.getAllNodes().keys()];
  if (ids.length === 0) return undefined;
  return ids[hint % ids.length];
}

function pickFrame(graph: SceneGraph, hint: number | null): string | null {
  if (hint === null) return null;
  const frames: string[] = [];
  for (const n of graph.getAllNodes().values()) {
    if (n.components.children) frames.push(n.id);
  }
  if (frames.length === 0) return null;
  return frames[hint % frames.length]!;
}

function wouldCreateCycle(
  graph: SceneGraph,
  movingId: string,
  targetParent: string | null,
): boolean {
  if (targetParent === null) return false;
  if (targetParent === movingId) return true;
  for (const desc of graph.getDescendants(movingId)) {
    if (desc.id === targetParent) return true;
  }
  return false;
}

/**
 * Run `ops` against the given `graph` + selection store. Silently skips ops
 * whose preconditions don't hold — keeps fast-check shrinking focused on
 * invariant violations, not model mistakes.
 */
export function applyAppOps(graph: SceneGraph, ops: AppOp[]): void {
  const usedIds = new Set<string>();
  const selection = useSelectionStore;

  for (const op of ops) {
    try {
      switch (op.kind) {
        case 'addRect': {
          if (usedIds.has(op.id) || graph.getNode(op.id)) break;
          graph.addNode(makeRect(op.id));
          usedIds.add(op.id);
          break;
        }
        case 'addFrame': {
          if (usedIds.has(op.id) || graph.getNode(op.id)) break;
          graph.addNode(makeFrame(op.id));
          usedIds.add(op.id);
          break;
        }
        case 'remove': {
          const id = pickLive(graph, op.targetHint);
          if (!id) break;
          graph.removeNode(id);
          break;
        }
        case 'move': {
          const id = pickLive(graph, op.targetHint);
          if (!id) break;
          const parent = pickFrame(graph, op.parentHint);
          if (wouldCreateCycle(graph, id, parent)) break;
          graph.moveNode(id, parent);
          break;
        }
        case 'select': {
          const id = pickLive(graph, op.targetHint);
          if (!id) break;
          selection.getState().select(nodeSceneTarget(id));
          break;
        }
        case 'setSelection': {
          const ids = op.targetHints
            .map((h) => pickLive(graph, h))
            .filter((id): id is string => id !== undefined);
          selection.getState().setSelection(nodeSceneTargets(ids));
          break;
        }
        case 'toggleSelect': {
          const id = pickLive(graph, op.targetHint);
          if (!id) break;
          selection.getState().toggleSelect(nodeSceneTarget(id));
          break;
        }
        case 'deselect': {
          const id = pickLive(graph, op.targetHint);
          if (!id) break;
          selection.getState().deselect(nodeSceneTarget(id));
          break;
        }
        case 'clearSelection': {
          selection.getState().clearSelection();
          break;
        }
        case 'setHovered': {
          const id =
            op.targetHint !== null
              ? (pickLive(graph, op.targetHint) ?? null)
              : null;
          selection
            .getState()
            .setHovered(id === null ? null : nodeSceneTarget(id));
          break;
        }
        case 'setEditingPathId': {
          const id =
            op.targetHint !== null
              ? (pickLive(graph, op.targetHint) ?? null)
              : null;
          selection.getState().setEditingPathId(id);
          break;
        }
      }
    } catch {
      // Invariant tests care about end-state, not partial-op throws.
    }
  }
}
