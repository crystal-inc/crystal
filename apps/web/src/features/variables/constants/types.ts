import type { VariableType } from '@repo/engine/variables';

/** Grouped variable types — ordered by popularity within each group. */
export const VARIABLE_TYPE_GROUPS: { label: string; types: VariableType[] }[] = [
  { label: 'Basic', types: ['color', 'dimension', 'number', 'string', 'boolean', 'opacity'] },
  { label: 'Typography', types: ['fontFamily', 'fontWeight', 'textCase', 'textDecoration'] },
  { label: 'Composite', types: ['typography', 'boxShadow', 'border', 'gradient', 'composition'] },
  { label: 'Animation', types: ['duration', 'cubicBezier'] },
];

/** Flat display order derived from groups. */
export const VARIABLE_TYPE_ORDER: VariableType[] = VARIABLE_TYPE_GROUPS.flatMap((g) => g.types);

/** Human-readable labels for variable types. */
export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = {
  color: 'Color',
  dimension: 'Dimension',
  number: 'Number',
  string: 'String',
  boolean: 'Boolean',
  opacity: 'Opacity',
  fontFamily: 'Font Family',
  fontWeight: 'Font Weight',
  textCase: 'Text Case',
  textDecoration: 'Text Decoration',
  typography: 'Typography',
  boxShadow: 'Box Shadow',
  border: 'Border',
  gradient: 'Gradient',
  composition: 'Composition',
  duration: 'Duration',
  cubicBezier: 'Cubic Bezier',
};

export { COMPOSITE_VARIABLE_TYPES } from '@repo/engine/variables';
