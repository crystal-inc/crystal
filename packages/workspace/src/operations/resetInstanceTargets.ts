import { hasComponent } from '@repo/engine/nodes';
import {
  resetInstancePropertyOverrides,
  type InstanceOverrideGroup,
  type InstancePropertyOverride,
  type ComponentLayerPath,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import type { WorkspaceMutationContext } from '../mutations';
import type { ValueSourceWorkspace } from '../design-document/WorkspaceSceneView';
import { settleComponentSourceWrites } from './values/componentSourceScope';
import type { ValueSourcePropagationOptions } from './values/propagateValueSources';

export type ResetInstanceTargetRequest =
  | {
      readonly kind: 'subtree';
      readonly target: SceneTarget;
    }
  | {
      readonly kind: 'group';
      readonly target: SceneTarget;
      readonly group: InstanceOverrideGroup;
    };

export interface PlanResetInstanceTargetsInput {
  readonly pageId: string;
  readonly resets: readonly ResetInstanceTargetRequest[];
}

export interface ResetInstanceTargetUpdate {
  readonly instanceId: string;
  readonly properties: readonly InstancePropertyOverride[];
}

export interface ResetInstanceTargetsPlan {
  readonly pageId: string;
  readonly updates: readonly ResetInstanceTargetUpdate[];
}

interface InstanceOverrideAddress {
  readonly instanceId: string;
  readonly layerPath: ComponentLayerPath;
}

function resolveInstanceOverrideAddress(
  graph: Pick<SceneGraphLike, 'getNode'>,
  target: SceneTarget,
): InstanceOverrideAddress | null {
  const instanceId = target.kind === 'node' ? target.nodeId : target.instanceId;
  const node = graph.getNode(instanceId);
  if (!node || !hasComponent(node, 'instance')) return null;
  return {
    instanceId,
    layerPath: target.kind === 'node' ? [] : target.layerPath,
  };
}

/**
 * Compute all per-instance replacement lists before opening a transaction.
 * Requests for the same instance compose in input order and produce one write.
 */
export function planResetInstanceTargets(
  graph: Pick<SceneGraphLike, 'getNode'>,
  input: PlanResetInstanceTargetsInput,
): ResetInstanceTargetsPlan {
  const originalByInstance = new Map<
    string,
    readonly InstancePropertyOverride[]
  >();
  const nextByInstance = new Map<string, readonly InstancePropertyOverride[]>();
  const instanceOrder: string[] = [];

  for (const request of input.resets) {
    const address = resolveInstanceOverrideAddress(graph, request.target);
    if (!address) continue;
    const instance = graph.getNode(address.instanceId);
    if (!instance) continue;
    const original =
      originalByInstance.get(address.instanceId) ??
      instance.components.instanceOverrides?.properties ??
      [];
    if (!originalByInstance.has(address.instanceId)) {
      originalByInstance.set(address.instanceId, original);
      instanceOrder.push(address.instanceId);
    }
    const current = nextByInstance.get(address.instanceId) ?? original;
    const next = resetInstancePropertyOverrides(
      current,
      request.kind === 'subtree'
        ? { kind: 'subtree', layerPath: address.layerPath }
        : {
            kind: 'group',
            layerPath: address.layerPath,
            group: request.group,
          },
    );
    nextByInstance.set(address.instanceId, next);
  }

  const updates = instanceOrder.flatMap((instanceId) => {
    const original = originalByInstance.get(instanceId)!;
    const properties = nextByInstance.get(instanceId) ?? original;
    if (properties.length === original.length) return [];
    return [{ instanceId, properties }];
  });
  return { pageId: input.pageId, updates };
}

/**
 * Apply one preflighted reset plan through its owning page mutation. A reset
 * override may have picked what a slot renders (a swap, a property value) or a
 * Theme; the layers drawn through an instance whose reset did are settled too.
 */
export function resetInstanceTargets(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  plan: ResetInstanceTargetsPlan,
  options: ValueSourcePropagationOptions = {},
): void {
  const graph = mutation.scene(plan.pageId);
  const writes = plan.updates.map(({ instanceId, properties }) => {
    const before = graph.getNode(instanceId)?.components;
    return {
      pageId: plan.pageId,
      nodeId: instanceId,
      component: 'instanceOverrides',
      before,
      after: before && {
        ...before,
        instanceOverrides: { properties: [...properties] },
      },
    };
  });
  graph.batchUpdate(() => {
    for (const update of plan.updates) {
      graph.updateComponent(update.instanceId, 'instanceOverrides', {
        properties: update.properties,
      });
    }
  });
  settleComponentSourceWrites(doc, mutation, writes, options);
}
