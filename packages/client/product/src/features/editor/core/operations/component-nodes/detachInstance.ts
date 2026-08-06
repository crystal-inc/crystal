import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { hasComponent } from '@repo/engine/nodes';
import {
  deepCloneSubtree,
  materializeInstanceCollectionOverride,
  resolveInstanceCollectionItems,
} from '@repo/engine/scene';

/** Appearance an instance inherits per collection, with override semantics. */
const INHERITED_APPEARANCE = ['fills', 'strokes', 'effects'] as const;
/** Shape-level appearance that lives only on the variant root. */
const VARIANT_ROOT_APPEARANCE = ['cornerRadius', 'cornerSmoothing'] as const;

/**
 * Internal logic for detachInstance — pure work, no atomic boundary.
 * Use `detachInstance` (without underscore) from external callers.
 */
async function _detachInstance(
  input: { instanceId: NodeId },
): Promise<OperationResult> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();
    const instance = graph.getNode(input.instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return { ok: false, error: { code: 'not-instance', message: 'node is not an instance' } };
    }

    const variantId = instance.components.instance.activeVariantId;
    const variant = graph.getNode(variantId);
    if (!variant || !hasComponent(variant, 'children')) {
      return { ok: false, error: { code: 'no-variant', message: 'active variant not found' } };
    }

    const variantChildrenIds = [...graph.getChildIds(variantId)];

    // Take over the appearance the node was DISPLAYING but does not own. An
    // inheriting instance carries no fills, strokes or effects of its own — it
    // shows the variant's — so dropping the link without copying them first
    // turns a component into an empty frame in front of the user. Must run
    // BEFORE the flag comes off: materializing is defined for an instance.
    for (const key of INHERITED_APPEARANCE) {
      const items = resolveInstanceCollectionItems(graph, instance, key);
      if (items !== undefined) {
        materializeInstanceCollectionOverride(graph, input.instanceId, key, items);
      }
    }
    // The same for the shape-level appearance, which has no override mechanism
    // and therefore lives only on the variant root. An instance's own copy is a
    // factory default nobody chose and nobody ever saw — the renderer paints the
    // variant root — so the variant's value wins outright, and its ABSENCE wins
    // too. The node has to look the same the instant after detaching as the
    // instant before.
    for (const key of VARIANT_ROOT_APPEARANCE) {
      const inherited = variant.components[key];
      if (inherited !== undefined) {
        scene.updateComponent(input.instanceId, key, { ...inherited });
      } else if (hasComponent(instance, key)) {
        scene.removeComponent(input.instanceId, key);
      }
    }

    // Give the node a children bag so it can act as a regular frame, clipping as
    // the VARIANT did. The renderer draws an instance by painting the variant
    // root, so the variant's value is what the user was seeing — an instance's
    // own bag carries a default nobody chose. A component that let its content
    // overflow must keep letting it.
    scene.updateComponent(input.instanceId, 'children', {
      clipContent: variant.components.children.clipContent,
    });

    // Drop the `instance` flag — the node is now a plain frame and can
    // accept children through the normal hierarchy rules.
    scene.removeComponent(input.instanceId, 'instance');

    // Clone the variant's children into the frame.
    for (const childId of variantChildrenIds) {
      const clones = deepCloneSubtree(graph, childId);
      if (clones.length === 0) continue;

      clones[0]!.parentId = null;
      scene.addNode(clones[0]!, input.instanceId);
      for (let i = 1; i < clones.length; i++) {
        scene.addNode(clones[i]!, clones[i]!.parentId);
      }
    }

    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'detach-instance-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

export async function detachInstance(
  input: { instanceId: NodeId },
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Detach instance', () => _detachInstance(input));
}
