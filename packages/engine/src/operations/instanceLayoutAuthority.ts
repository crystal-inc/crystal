import type { PropertyTarget } from '../nodes/propertySchema/types';
import type { BaseNode } from '../nodes/types';
import type { SerializedPropertyValue } from '../scene/componentIdentity';
import { isInstanceLayoutScalarOverrideProperty } from '../nodes/propertySchema/accessors';

/**
 * Instance roots inherit layout structure from their component source. Only
 * physical padding and spacing are occurrence-owned leaf properties.
 */
export function permitsInstanceRootLayoutOverride(
  _node: BaseNode,
  property: PropertyTarget,
  value: SerializedPropertyValue,
): boolean {
  if (property.kind !== 'component-field' || property.component !== 'children')
    return true;
  const path = property.path.join('.');
  if (!isInstanceLayoutScalarOverrideProperty(property)) return false;
  if (value.kind === 'value') return true;
  return path === 'flexLayout.counterAxis.gap';
}
