import { hasComponent } from '../nodes/guards';
import { materializeTextOverrideOnYFragment } from '../nodes/text/plainText';
import type {
  BaseNode,
  ComponentPropertyDef,
  OptionalComponentKey,
} from '../nodes/types';
import { COLLECTION_KEYS, type SceneGraphLike } from '../scene/SceneGraphLike';
import { deepCloneSubtree } from '../scene/componentHelpers';
import {
  materializeInstanceCollectionOverride,
  resolveInstanceCollectionItems,
} from '../scene/instanceAppearance';
import {
  isChildVisibleInInstance,
  resolveComponentPropertyValue,
  resolveTextOverride,
} from '../scene/componentProperties';

export interface DetachInstanceFailure {
  readonly code: 'not-instance' | 'no-variant' | 'detach-instance-failed';
  readonly message: string;
  readonly cause?: unknown;
}

/** Shape-level appearance inherited directly from the active variant root. */
const VARIANT_ROOT_APPEARANCE = [
  'cornerRadius',
  'cornerSmoothing',
] as const satisfies readonly OptionalComponentKey[];

function materializeComponentPropertyRefs(
  graph: SceneGraphLike,
  outerInstance: BaseNode,
  definitions: readonly ComponentPropertyDef[],
  clone: BaseNode,
): void {
  const refs = clone.components.componentPropertyRefs;
  if (refs === undefined) return;

  if (refs.visible !== undefined) {
    clone.components.appearance.visible = isChildVisibleInInstance(
      clone,
      outerInstance,
      definitions,
    );
  }

  if (refs.characters !== undefined && clone.components.text !== undefined) {
    const characters = resolveTextOverride(outerInstance, clone, definitions);
    if (characters !== null) {
      materializeTextOverrideOnYFragment(clone.components.text.doc, characters);
    }
  }

  if (
    refs.mainComponent !== undefined &&
    clone.components.instance !== undefined
  ) {
    const targetId = resolveComponentPropertyValue(
      outerInstance,
      refs.mainComponent,
      definitions,
    );
    const target =
      typeof targetId === 'string' ? graph.getNode(targetId) : undefined;
    if (target?.components.componentSet !== undefined) {
      clone.components.instance.componentSetId = target.id;
      clone.components.instance.variantId =
        target.components.componentSet.defaultVariantId;
    }
  }

  delete clone.components.componentPropertyRefs;
}

/**
 * Detach one instance in place without opening a transaction boundary.
 *
 * The caller owns atomicity so this mutation can participate in a larger user
 * action such as deleting a component source and preserving all of its live
 * instances in the same undo step.
 */
export function detachInstanceInPlace(
  graph: SceneGraphLike,
  instanceId: string,
): DetachInstanceFailure | null {
  try {
    const instance = graph.getNodeLive(instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return { code: 'not-instance', message: 'node is not an instance' };
    }

    const variantId = instance.components.instance.variantId;
    const variant = graph.getNodeLive(variantId);
    if (!variant || !hasComponent(variant, 'children')) {
      return { code: 'no-variant', message: 'active variant not found' };
    }

    const definitions =
      graph.getNodeLive(instance.components.instance.componentSetId)?.components
        .componentPropertyDefs?.definitions ?? [];
    const materializedChildren = [...graph.getChildIds(variantId)].map(
      (childId) => {
        const clones = deepCloneSubtree(graph, childId, 'independent');
        for (const clone of clones) {
          materializeComponentPropertyRefs(graph, instance, definitions, clone);
        }
        return clones;
      },
    );

    for (const key of COLLECTION_KEYS) {
      const items = resolveInstanceCollectionItems(graph, instance, key);
      if (items !== undefined) {
        materializeInstanceCollectionOverride(graph, instanceId, key, items);
      }
    }

    for (const key of VARIANT_ROOT_APPEARANCE) {
      const inherited = variant.components[key];
      if (inherited !== undefined) {
        graph.updateComponent(instanceId, key, { ...inherited });
      } else if (hasComponent(instance, key)) {
        graph.removeComponent(instanceId, key);
      }
    }

    graph.updateComponent(instanceId, 'children', {
      ...variant.components.children,
      clipContent: variant.components.children.clipContent ?? false,
      layout: variant.components.children.layout ?? null,
    });
    if (hasComponent(instance, 'componentProperties')) {
      graph.removeComponent(instanceId, 'componentProperties');
    }
    if (hasComponent(instance, 'componentPropertyRefs')) {
      graph.removeComponent(instanceId, 'componentPropertyRefs');
    }
    if (hasComponent(instance, 'instanceOverrides')) {
      graph.removeComponent(instanceId, 'instanceOverrides');
    }
    graph.removeComponent(instanceId, 'instance');

    for (const clones of materializedChildren) {
      if (clones.length === 0) continue;

      clones[0]!.parentId = null;
      graph.addNode(clones[0]!, instanceId);
      for (let i = 1; i < clones.length; i++) {
        graph.addNode(clones[i]!, clones[i]!.parentId);
      }
    }

    return null;
  } catch (cause) {
    return {
      code: 'detach-instance-failed',
      message: cause instanceof Error ? cause.message : String(cause),
      cause,
    };
  }
}
