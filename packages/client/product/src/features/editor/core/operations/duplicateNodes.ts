import {
  runStepsInSlices,
  writeInSlices,
  type DuplicateNodesInput,
  type OperationResult,
  type WriteSlices,
} from '@repo/workspace/operations';
import {
  prepareDuplicateForest,
  prepareDuplicateForestSteps,
  type DuplicateForestFailure,
} from '@repo/engine/operations';
import type { Point } from '@repo/engine/geometry';
import { nodeSceneTargets, type SceneGraphLike } from '@repo/engine/scene';
import { materializeSceneGeometry } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import {
  requireGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import {
  planDuplicatePlacement,
  type DuplicatePlacement,
} from './duplicatePlacement';
import { growSectionsToHold } from './growSectionsToHold';
import type { DuplicatePair } from './duplicateRepeat';

export interface DuplicateNodesData {
  rootIds: string[];
}

/** Map the engine's typed duplicate-forest failure to a `duplicate-failed` error. */
function duplicateFailure(
  error: DuplicateForestFailure,
): OperationResult<DuplicateNodesData> {
  return {
    ok: false,
    error: {
      code: 'duplicate-failed',
      message: duplicateFailureMessage(error),
    },
  };
}

function duplicateFailureMessage(error: DuplicateForestFailure): string {
  switch (error.kind) {
    case 'missing-source':
      return `Duplicate failed: source node "${error.sourceId}" does not exist.`;
    case 'invalid-root-set':
      return error.sourceIds.length === 0
        ? 'Duplicate failed: no nodes were selected.'
        : `Duplicate failed: "${error.sourceIds.join(', ')}" is not part of this duplicate.`;
    case 'singular-placement':
      return `Duplicate failed: "${error.sourceId}" has no finite placement to duplicate into.`;
    case 'stale-source':
      return `Duplicate failed: source "${error.sourceId}" changed before the duplicate could be applied.`;
    case 'already-materialized':
      // Unreachable here: each call prepares a fresh forest and materializes it once.
      return 'Duplicate failed: this duplicate was already applied.';
    default: {
      const exhaustive: never = error;
      throw new Error(
        `Unhandled duplicate forest failure: ${(exhaustive as DuplicateForestFailure).kind}`,
      );
    }
  }
}

/** In place: the copy keeps its original's position. */
const IN_PLACE: Point = { x: 0, y: 0 };

/**
 * Canonical duplicateNodes: prepare outside the action, materialize inside it as
 * one `Duplicate` undo step. Every failure, thrown or typed, resolves to
 * `{ ok: false }`. Each copy lands right after its original in the original's
 * parent, in place (see `planDuplicatePlacement`).
 *
 * A large selection is copied and written in `slices`, giving the thread back
 * between them; the write stays one action (one undo step, one outbound
 * update) and lands what one batch would.
 */
export async function duplicateNodes(
  input: DuplicateNodesInput,
  context?: WorkspaceSceneContext,
  selectCopies?: (targets: ReturnType<typeof nodeSceneTargets>) => void,
  slices: WriteSlices = MAIN_THREAD_WRITE_SLICES,
): Promise<OperationResult<DuplicateNodesData>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return inDuplicateOrder(doc, () =>
    runDuplicate(doc, input, context, selectCopies, slices),
  );
}

/** Duplicate what `read` answers once every running duplicate on `doc` has landed. */
export function duplicateAfterPending(
  doc: WorkspaceDoc,
  read: () => DuplicateRequest | null,
): Promise<OperationResult<DuplicateNodesData> | null> {
  return inDuplicateOrder(doc, async () => {
    const request = read();
    return request
      ? runDuplicate(
          doc,
          request.input,
          request.context,
          request.selectCopies,
          MAIN_THREAD_WRITE_SLICES,
          request.placement,
          request.onDuplicated,
          request.turns,
        )
      : null;
  });
}

export interface DuplicateRequest {
  readonly input: DuplicateNodesInput;
  readonly context?: WorkspaceSceneContext;
  readonly selectCopies?: (
    targets: ReturnType<typeof nodeSceneTargets>,
  ) => void;
  /** Where the copies land (`planDuplicatePlacement`); in place by default. */
  readonly placement?: DuplicatePlacement;
  /** Told each copy and its original once the copies are written. */
  readonly onDuplicated?: (pairs: readonly DuplicatePair[]) => void;
  /** How far to turn the copy of each original, keyed by the original. */
  readonly turns?: ReadonlyMap<string, number>;
}

/** Duplicates on one document run in turn: none prepares mid-write of another. */
const pendingDuplicates = new WeakMap<WorkspaceDoc, Promise<unknown>>();

function inDuplicateOrder<T>(
  doc: WorkspaceDoc,
  run: () => Promise<T>,
): Promise<T> {
  const turn = (pendingDuplicates.get(doc) ?? Promise.resolve()).then(run);
  pendingDuplicates.set(
    doc,
    turn.catch(() => undefined),
  );
  return turn;
}

async function runDuplicate(
  doc: WorkspaceDoc,
  input: DuplicateNodesInput,
  context: WorkspaceSceneContext | undefined,
  selectCopies:
    ((targets: ReturnType<typeof nodeSceneTargets>) => void) | undefined,
  slices: WriteSlices = MAIN_THREAD_WRITE_SLICES,
  placement: DuplicatePlacement = IN_PLACE,
  onDuplicated?: (pairs: readonly DuplicatePair[]) => void,
  turns?: ReadonlyMap<string, number>,
): Promise<OperationResult<DuplicateNodesData>> {
  try {
    // One graph for the whole duplicate: the page may change between slices.
    const graph = context?.graph ?? requireGraph();
    const prepared = await runStepsInSlices(
      prepareDuplicateForestSteps(graph, input.nodeIds),
      slices,
    );
    if (!prepared.ok) return duplicateFailure(prepared.error);
    return await executeOperationAction(
      doc,
      'Duplicate',
      async (): Promise<OperationResult<DuplicateNodesData>> => {
        // Planned inside the action, against the order the write will see.
        let forest = prepared.prepared;
        let started = forest.beginMaterialize(
          graph,
          planDuplicatePlacement(graph, forest, placement, turns),
        );
        if (!started.ok && started.error.kind === 'stale-source') {
          // Edited between slices: copy the sources as they stand now.
          const fresh = prepareDuplicateForest(graph, input.nodeIds);
          if (!fresh.ok) return duplicateFailure(fresh.error);
          forest = fresh.prepared;
          started = forest.beginMaterialize(
            graph,
            planDuplicatePlacement(graph, forest, placement, turns),
          );
        }
        if (!started.ok) return duplicateFailure(started.error);
        const { writer } = started;
        await writeInSlices(slices, (more) => writer.writeSlice(more));
        const pairs = forest.rootsInInsertionOrder.map((root) => ({
          sourceId: root.sourceId,
          copyId: root.resultId,
        }));
        // A copy placed beside its original stays inside its section.
        growSectionsToHold(
          graph,
          pairs
            .filter((pair) => movedFromSource(graph, pair))
            .map((pair) => pair.copyId),
        );
        // A duplicate inserted into current Flex changes the owning island.
        // Persist its one validated fixpoint in the same atomic action.
        materializeSceneGeometry(graph, writer.rootIds);
        onDuplicated?.(pairs);
        const targets = nodeSceneTargets(writer.rootIds);
        if (selectCopies) selectCopies(targets);
        // Not when the user went to another page meanwhile.
        else if (useSceneStore.getState().graph === graph)
          useSelectionStore.getState().setSelection(targets);
        return { ok: true, data: { rootIds: [...writer.rootIds] } };
      },
      context,
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'duplicate-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/** Whether a copy landed anywhere but on its original. */
function movedFromSource(
  graph: SceneGraphLike,
  { sourceId, copyId }: DuplicatePair,
): boolean {
  const source = graph.getNode(sourceId)?.components.transform;
  const copy = graph.getNode(copyId)?.components.transform;
  return (
    source !== undefined &&
    copy !== undefined &&
    (source.x !== copy.x || source.y !== copy.y)
  );
}
