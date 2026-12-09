import type { NodeId } from '../nodes/types';
import type { ComponentLayerId, ComponentLayerPath } from './componentIdentity';

declare const sceneTargetKeyBrand: unique symbol;

export type { ComponentLayerId, ComponentLayerPath } from './componentIdentity';

/** A concrete scene node or a logical layer rendered by a specific instance. */
export type SceneTarget =
  | { readonly kind: 'node'; readonly nodeId: NodeId }
  | {
      readonly kind: 'instance-layer';
      readonly instanceId: NodeId;
      readonly layerPath: ComponentLayerPath;
    };

/** Stable value identity used to key SceneTarget maps and sets. */
export type SceneTargetKey = string & {
  readonly [sceneTargetKeyBrand]: true;
};

export function nodeSceneTarget(nodeId: NodeId): SceneTarget {
  return { kind: 'node', nodeId };
}

export function nodeSceneTargets(nodeIds: Iterable<NodeId>): SceneTarget[] {
  return [...nodeIds].map(nodeSceneTarget);
}

export function sceneTargetKey(target: SceneTarget): SceneTargetKey {
  const parts =
    target.kind === 'node'
      ? ['node', target.nodeId]
      : ['instance-layer', target.instanceId, ...target.layerPath];
  return JSON.stringify(parts) as SceneTargetKey;
}

/** Incrementally encode the same key as sceneTargetKey when walking an instance.
 * Keep the open JSON array so siblings share its prefix and only the new layer
 * id needs escaping. The public key still has the canonical closing bracket. */
export class InstanceLayerKeyPath {
  private readonly prefix: string;

  private constructor(prefix: string) {
    this.prefix = prefix;
  }

  static root(instanceId: NodeId): InstanceLayerKeyPath {
    return new InstanceLayerKeyPath(
      JSON.stringify(['instance-layer', instanceId]).slice(0, -1),
    );
  }

  child(layerId: ComponentLayerId): InstanceLayerKeyPath {
    return new InstanceLayerKeyPath(
      this.prefix + ',' + JSON.stringify(layerId),
    );
  }

  get key(): SceneTargetKey {
    return (this.prefix + ']') as SceneTargetKey;
  }
}

/** The structural parent of an exact layer path, without resolving its geometry. */
export function instanceLayerParentTarget(
  instanceId: NodeId,
  layerPath: ComponentLayerPath,
): SceneTarget {
  return layerPath.length <= 1
    ? nodeSceneTarget(instanceId)
    : { kind: 'instance-layer', instanceId, layerPath: layerPath.slice(0, -1) };
}
