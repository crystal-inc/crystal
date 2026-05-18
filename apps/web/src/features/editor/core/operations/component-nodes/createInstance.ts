import type { CreateInstanceInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { findFrameAtPoint, isInsideComponent } from '@repo/engine/scene';
import { getParentWorldOffset } from '@repo/engine/geometry';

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
): OperationResult<{ instanceId: NodeId }> {
  try {
    const scene = useSceneStore.getState();
    const selection = useSelectionStore.getState();
    const graph = requireGraph();

    const setNode = graph.getNode(input.componentSetId);
    if (!setNode || !hasComponent(setNode, 'componentSet')) {
      return { ok: false, error: { code: 'not-component-set', message: 'node is not a component set' } };
    }

    const activeVariantId = input.variantId ?? setNode.components.componentSet.defaultVariantId;
    const variant = graph.getNode(activeVariantId);
    if (!variant) {
      return { ok: false, error: { code: 'no-variant', message: 'variant not found' } };
    }

    const { width, height } = variant.components.transform;

    const instance = createNode('frame', {
      x: input.position.x,
      y: input.position.y,
      width,
      height,
    }, {
      fills: { fills: [] },
    });

    // Find parent frame — skip any frame that is part of a component
    const rawFrameId = findFrameAtPoint(graph, input.position.x, input.position.y);
    const rawFrame = rawFrameId ? graph.getNode(rawFrameId) : null;
    const frameId = rawFrame
      && !hasComponent(rawFrame, 'componentSet')
      && !hasComponent(rawFrame, 'component')
      && !isInsideComponent(graph, rawFrameId!)
      ? rawFrameId
      : null;

    if (frameId) {
      const offset = getParentWorldOffset(graph, frameId);
      instance.components.transform.x -= offset.x;
      instance.components.transform.y -= offset.y;
      scene.addNode(instance, frameId);
    } else {
      scene.addNode(instance);
    }

    scene.updateComponent(instance.id, 'instance', {
      mainComponentId: input.componentSetId,
      activeVariantId,
    });

    scene.updateNode(instance.id, { name: setNode.name });
    selection.setSelection([instance.id]);

    return { ok: true, data: { instanceId: instance.id as NodeId } };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'create-instance-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

/**
 * Canonical createInstance — typed surface input, OperationResult envelope.
 * Async to satisfy `WorkspaceActions`; delegates to the sync core since all
 * mutations are synchronous store writes.
 */
export async function createInstance(
  input: CreateInstanceInput,
): Promise<OperationResult<{ instanceId: NodeId }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Create instance', () => createInstanceSync(input));
}
