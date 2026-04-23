import type { SceneGraphLike } from '@repo/engine/scene';
import type { CompositeVariableType, BindingTarget } from '@repo/engine/variables';
import { bindVariable } from './bindVariable';

/** Sub-fields for each composite variable type and their corresponding BindingTargets */
const TYPOGRAPHY_FIELDS: Array<BindingTarget & { kind: 'text' }> = [
  { kind: 'text', field: 'fontSize' },
  { kind: 'text', field: 'fontFamily' },
  { kind: 'text', field: 'fontWeight' },
  { kind: 'text', field: 'lineHeight' },
  { kind: 'text', field: 'letterSpacing' },
  { kind: 'text', field: 'paragraphSpacing' },
  { kind: 'text', field: 'textCase' },
  { kind: 'text', field: 'textDecoration' },
];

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
