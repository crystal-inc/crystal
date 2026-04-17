import type { VariableType } from '@repo/engine/variables';

/** Display order for variable types in lists and menus. */
export const VARIABLE_TYPE_ORDER: VariableType[] = [
  'color', 'opacity', 'dimension', 'number', 'string', 'boolean',
  'fontFamily', 'fontWeight', 'textCase', 'textDecoration',
  'duration', 'cubicBezier',
  'typography', 'boxShadow', 'border', 'composition', 'gradient',
];

/** Human-readable labels for variable types. */
export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = {
  color: 'Color',
  opacity: 'Opacity',
  dimension: 'Dimension',
  number: 'Number',
  string: 'String',
  boolean: 'Boolean',
  fontFamily: 'Font Family',
  fontWeight: 'Font Weight',
  textCase: 'Text Case',
  textDecoration: 'Text Decoration',
  duration: 'Duration',
  cubicBezier: 'Cubic Bezier',
  typography: 'Typography',
  boxShadow: 'Box Shadow',
  border: 'Border',
  composition: 'Composition',
  gradient: 'Gradient',
};

/** Variable types that are composites (multi-field). */
export const COMPOSITE_VARIABLE_TYPES: ReadonlySet<VariableType> = new Set([
  'typography', 'boxShadow', 'border', 'composition', 'gradient',
]);
