import type { OperationResult } from '@repo/workspace/operations';
import {
  resolvePropertyAvailability,
  type BaseNode,
  type PrototypeFlowStart,
  type PrototypeInteraction,
} from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  EditIntentRejectedError,
  type EditIntent,
} from '@repo/engine/operations';
import {
  isLockedOnCanvas,
  nodeSceneTarget,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import { prototypeOf } from '@/features/editor/core/prototype/prototypeTypes';

/** One undo label per prototype verb, so each lands as a recognisable step. */
export const PROTOTYPE_LABEL = {
  addInteraction: 'Add interaction',
  editInteraction: 'Edit interaction',
  removeInteraction: 'Remove interaction',
  connect: 'Connect to frame',
  setFlowStart: 'Set flow start',
  clearFlowStart: 'Remove flow start',
} as const;

/**
 * Whether a canvas gesture may edit `node`'s prototype: the engine's property
 * decision for the node itself (the one `commitPrototype` is refused by and
 * the Prototype tab reads, which refuses a slice and admits an instance), and
 * the canvas lock rule, since a gesture on the canvas never edits a locked
 * layer. For gestures with no panel to ask, such as the canvas connect handle.
 */
export function canEditPrototypeOnCanvas(
  graph: Pick<SceneGraphLike, 'getNode'>,
  node: BaseNode,
): boolean {
  return (
    !isLockedOnCanvas(graph, node.id) &&
    resolvePropertyAvailability({
      property: PROPERTY_TARGET.prototype.interactions,
      targets: [{ target: nodeSceneTarget(node.id), node }],
    }).decision.enabled
  );
}

export type PrototypeEditFailureCode =
  | 'missing-node'
  | 'missing-interaction'
  | 'missing-frame'
  | 'not-a-screen'
  | 'interaction-limit'
  | 'invalid-name'
  | 'not-editable'
  | 'edit-failed';

export interface PrototypeEditFailure {
  readonly ok: false;
  readonly error: {
    code: PrototypeEditFailureCode;
    message: string;
    cause?: unknown;
  };
}

export function prototypeEditFailure(
  code: PrototypeEditFailureCode,
  message: string,
  cause?: unknown,
): PrototypeEditFailure {
  return {
    ok: false,
    error: { code, message, ...(cause === undefined ? {} : { cause }) },
  };
}

/**
 * What one edit writes. A field left out is not touched; `flowStart: null`
 * clears it. Writing the empty component leaves no component at all.
 */
export type PrototypeEditPlan<T> =
  | {
      readonly ok: true;
      readonly interactions?: readonly PrototypeInteraction[];
      readonly flowStart?: PrototypeFlowStart | null;
      readonly data: T;
    }
  | PrototypeEditFailure;

export interface PrototypeEditInput {
  readonly node: BaseNode;
  readonly graph: SceneGraphLike;
  readonly interactions: readonly PrototypeInteraction[];
  readonly flowStart: PrototypeFlowStart | undefined;
}

/** What one write sets on one node: as a `PrototypeEditPlan`'s fields. */
export interface PrototypeNodeWrite {
  readonly nodeId: string;
  readonly interactions?: readonly PrototypeInteraction[];
  readonly flowStart?: PrototypeFlowStart | null;
}

/** What an edit spanning several nodes writes; see {@link commitPrototypeWrites}. */
export type PrototypeWritesPlan<T> =
  | {
      readonly ok: true;
      readonly writes: readonly PrototypeNodeWrite[];
      readonly data: T;
    }
  | PrototypeEditFailure;

/**
 * Read the node an edit addresses, plan its next prototype with `next`, and
 * commit the changed fields as ONE labelled workspace action through property
 * intents. The engine's property decision is the only editability rule: a
 * slice or an instance layer is refused there and nothing is written. A lock
 * guards only the canvas, so a gesture there asks
 * {@link canEditPrototypeOnCanvas} first.
 */
export function commitPrototype<T>(
  label: string,
  nodeId: string,
  context: WorkspaceSceneContext | undefined,
  next: (input: PrototypeEditInput) => PrototypeEditPlan<T>,
): Promise<OperationResult<T>> {
  return commitPrototypeWrites(label, context, (graph) => {
    const node = graph.getNode(nodeId);
    if (!node) {
      return prototypeEditFailure(
        'missing-node',
        'Not saved: the layer no longer exists.',
      );
    }
    const current = prototypeOf(node);
    const planned = next({
      node,
      graph,
      interactions: current?.interactions ?? [],
      flowStart: current?.flowStart,
    });
    if (!planned.ok) return planned;
    const { ok: _ok, data, ...write } = planned;
    return { ok: true, writes: [{ nodeId, ...write }], data };
  });
}

/**
 * Plan prototype writes on one or more nodes with `plan` and commit them as
 * ONE labelled workspace action — the same rules as {@link commitPrototype},
 * for an edit that also touches another node (a connection that starts the
 * page's first flow on its screen). Any refused write writes nothing.
 */
export async function commitPrototypeWrites<T>(
  label: string,
  context: WorkspaceSceneContext | undefined,
  plan: (graph: SceneGraphLike) => PrototypeWritesPlan<T>,
): Promise<OperationResult<T>> {
  try {
    const graph: SceneGraphLike = context?.graph ?? requireGraph();
    const planned = plan(graph);
    if (!planned.ok) return planned;
    const intents: EditIntent[] = [];
    for (const write of planned.writes) {
      const target = nodeSceneTarget(write.nodeId);
      if (write.interactions !== undefined) {
        intents.push(
          createSetPropertyIntent(
            target,
            PROPERTY_TARGET.prototype.interactions,
            [...write.interactions],
          ),
        );
      }
      if (write.flowStart !== undefined) {
        intents.push(
          createSetPropertyIntent(
            target,
            PROPERTY_TARGET.prototype.flowStart,
            write.flowStart ?? undefined,
          ),
        );
      }
    }
    await commitEditIntents(
      label,
      intents,
      graph,
      context?.doc,
      context?.captureSelection,
      true,
      context,
    );
    return { ok: true, data: planned.data };
  } catch (error) {
    if (error instanceof EditIntentRejectedError) {
      return prototypeEditFailure(
        'not-editable',
        `Not saved: this layer's prototype can't be edited (${error.decision.reason}).`,
        error,
      );
    }
    return prototypeEditFailure(
      'edit-failed',
      `Not saved: ${error instanceof Error ? error.message : String(error)}`,
      error,
    );
  }
}
