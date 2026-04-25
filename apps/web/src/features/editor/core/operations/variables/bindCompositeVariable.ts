import type { SceneGraphLike } from '@repo/engine/scene';
import { TYPOGRAPHY_FIELDS, type CompositeVariableType } from '@repo/engine/variables';
import { bindVariable } from './bindVariable';

/**
 * Expand a composite variable into N atomic bindings on a node.
 *
 * Each sub-field is bound to the same `variablePath` with the `subField`
 * set to the field name, so the resolution engine can extract the correct
 * piece from the composite value.
 */
export function bindCompositeVariable(
  graph: SceneGraphLike,
  nodeId: string,
  variablePath: string,
  compositeType: CompositeVariableType,
): void {
  switch (compositeType) {
    case 'typography':
      for (const target of TYPOGRAPHY_FIELDS) {
        bindVariable(graph, nodeId, target, variablePath, target.field);
      }
      break;

    // Future composite types (boxShadow, border, composition, gradient)
    // will be added here as they gain UI support.
  }
}
