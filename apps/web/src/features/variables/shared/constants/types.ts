import type { VariableType } from '@repo/engine/variables';

/** Grouped variable types — ordered by popularity within each group. */
export const VARIABLE_TYPE_GROUPS: { label: string; types: VariableType[] }[] = [
  { label: 'Basic', types: ['color', 'dimension', 'number', 'string', 'boolean', 'opacity', 'asset', 'other'] },
  { label: 'Typography', types: ['fontFamily', 'fontWeight', 'textCase', 'textDecoration'] },
  { label: 'Composite', types: ['typography', 'boxShadow', 'border', 'gradient', 'composition'] },
  { label: 'Animation', types: ['duration', 'cubicBezier'] },
];

/**
 * Flat display order for Variable Manager sections.
 * Mirrors Tokens Studio's `config/tokenType.defs.json` section order where
 * our types exist. Types that only exist in TS today (sizing, spacing,
 * borderRadius, borderWidth, fontSize, lineHeight, letterSpacing,
 * paragraphSpacing) collapse into our umbrella `dimension` section; `text`
 * collapses into `string`. Full separation ships in Phase 2 of the
 * variables spec.
 */
export const VARIABLE_TYPE_ORDER: VariableType[] = [
  'dimension',  // covers sizing, spacing, borderRadius, borderWidth, fontSize, lineHeight, letterSpacing, paragraphSpacing until Phase 2
  'color',
  'border',
  'opacity',
  'boxShadow',
  'gradient',
  'typography',
  'fontFamily',
  'fontWeight',
  'textCase',
  'textDecoration',
  'composition',
  'asset',
  'duration',
  'cubicBezier',
  'boolean',
  'string',     // = "Text" in TS
  'number',
  'other',
];

/** Human-readable labels for variable types. */
export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = {
  color: 'Color',
  dimension: 'Dimension',
  number: 'Number',
  string: 'Text',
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
  asset: 'Asset',
  other: 'Other',
  duration: 'Duration',
  cubicBezier: 'Cubic Bezier',
};
