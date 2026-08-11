import type { NodeId } from '../nodes/types';

declare const componentLayerIdBrand: unique symbol;
declare const sceneTargetKeyBrand: unique symbol;

/** Persistent logical identity of a layer inside one component family. */
export type ComponentLayerId = string & {
  readonly [componentLayerIdBrand]: true;
};

/** A logical route from an instance root to a rendered component layer. */
export type ComponentLayerPath = readonly ComponentLayerId[];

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

export function sceneTargetKey(target: SceneTarget): SceneTargetKey {
  const parts =
    target.kind === 'node'
      ? ['node', target.nodeId]
      : ['instance-layer', target.instanceId, ...target.layerPath];
  return JSON.stringify(parts) as SceneTargetKey;
}
