import { findScenePage } from '../../engine/scenePage';
import {
  concatAffine,
  getWorldTransform,
  invertAffine,
  nodeWorldAffine,
  transformAffine,
  transformComponentFromAffine,
} from '@repo/engine/geometry';
import type {
  CreateInstanceInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createInstanceNode, hasComponent } from '@repo/engine/nodes';
import {
  isValidInstanceParent,
  nodeSceneTarget,
  setInstancePropertyOverride,
  type SceneGraph,
} from '@repo/engine/scene';
import { insertAtWorldPoint } from '@repo/engine/operations';

/**
 * Canonical createInstance — exported in TWO forms because the renderer's
 * `CanvasStateProvider.createInstance` adapter (called from gesture handlers
 * inside a `state.commit` atomic context) needs the sync version, while the
 * surface contract (`WorkspaceActions.createInstance`) needs the async
 * atomic-wrapped version for plugins.
 *
 * Logic lives in `createInstanceSync` (which IS the internal logic — it's
 * exported because the renderer adapter needs it). `createInstance` is a
 * thin async wrapper that adds the atomic boundary for plugin callers.
 *
 * No `_createInstance` underscore-internal helper — `createInstanceSync`
 * already plays that role, just exported with `Sync` suffix for adapter
 * discovery. This is the only op with this split; all others use the
 * standard `_op` (internal) + `op` (atomic wrapper) convention.
 */
export function createInstanceSync(
  input: CreateInstanceInput,
  context?: {
    readonly graph: SceneGraph;
    readonly selection: Pick<
      ReturnType<typeof useSelectionStore.getState>,
      'setSelection'
    >;
  },
  reservedName?: string,
): OperationResult<{ instanceId: NodeId }> {
  try {
    const graph = context?.graph ?? requireGraph();
    const selection = context?.selection ?? useSelectionStore.getState();

    // The set may live on another page: an instance names it by id and the
    // component index resolves it from wherever it is.
    const source = resolveSourceGraph(graph, input.componentSetId);
    const setNode = source.getNode(input.componentSetId);
    if (!setNode || !hasComponent(setNode, 'componentSet')) {
      return {
        ok: false,
        error: {
          code: 'not-component-set',
          message: 'node is not a component set',
        },
      };
    }

    const variantId =
      input.variantId ?? setNode.components.componentSet.defaultVariantId;
    const variant = source.getNode(variantId);
    if (!variant) {
      return {
        ok: false,
        error: { code: 'no-variant', message: 'variant not found' },
      };
    }

    const { width, height } = variant.components.transform;

    const initialWorldPose = {
      x: input.position.x,
      y: input.position.y,
      width,
      height,
      rotation: getWorldTransform(source, variantId).rotation,
    };
    const instance = createInstanceNode({
      transform: initialWorldPose,
      componentSetId: input.componentSetId,
      variantId,
    });

    // Instances must not parent into component sets, components, or anything
    // descended from a component — would create a self-reference cycle.
    instance.name = reservedName ?? setNode.name;
    if (reservedName !== undefined) {
      instance.components.instanceOverrides = {
        properties: setInstancePropertyOverride(
          instance.components.instanceOverrides?.properties ?? [],
          {
            layerPath: [],
            property: { kind: 'node-field', field: 'name' },
            value: { kind: 'value', value: reservedName },
          },
        ),
      };
    }
    insertAtWorldPoint(graph, instance, input.position.x, input.position.y, {
      preserveName: reservedName !== undefined,
      parentPredicate: (parent) =>
        isValidInstanceParent(parent, (id) => graph.getNode(id)),
    });

    // Rotation is copied only at creation. Map the initial world pose into
    // the chosen parent's coordinates; later source/variant switches never
    // write an occurrence's placement.
    const parentId = graph.getNode(instance.id)?.parentId;
    if (parentId) {
      const localPose = transformComponentFromAffine(
        initialWorldPose,
        concatAffine(
          invertAffine(nodeWorldAffine(graph, parentId)),
          transformAffine(initialWorldPose),
        ),
      );
      if (!localPose) throw new Error('Invalid instance placement');
      graph.updateComponent(instance.id, 'transform', localPose, {
        preserveFractionalTransform: true,
      });
    }

    selection.setSelection([nodeSceneTarget(instance.id)]);

    return { ok: true, data: { instanceId: instance.id as NodeId } };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'create-instance-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/** The graph holding a component set: this one, else the page the index finds it on. */
function resolveSourceGraph(
  graph: SceneGraph,
  componentSetId: string,
): SceneGraph {
  if (graph.getNode(componentSetId)) return graph;
  const doc = getCurrentDoc();
  const pageId = findScenePage(doc, graph)?.id;
  if (!doc || !pageId) return graph;
  const resolved = doc.componentRegistry.resolveComponentSet({
    pageId,
    nodeId: componentSetId,
  });
  return (
    (resolved && doc.getPage(resolved.address.pageId)?.sceneGraph) ?? graph
  );
}

/**
 * Canonical createInstance — typed surface input, OperationResult envelope.
 * Async to satisfy `WorkspaceActions`; delegates to the sync core since all
 * mutations are synchronous store writes.
 */
export async function createInstance(
  input: CreateInstanceInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult<{ instanceId: NodeId }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    'Create instance',
    () => createInstanceSync(input),
    context,
  );
}
