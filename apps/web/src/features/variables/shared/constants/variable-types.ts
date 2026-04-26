import type { VariableType } from '@repo/engine/variables';

/** Grouped variable types — ordered by popularity within each group. */
export const VARIABLE_TYPE_GROUPS: { label: string; types: VariableType[] }[] = [
  { label: 'Basic', types: ['color', 'number', 'string', 'boolean', 'opacity', 'asset', 'other'] },
  { label: 'Dimension', types: ['sizing', 'spacing', 'borderRadius', 'borderWidth', 'fontSize', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'paragraphIndent', 'dimension'] },
  { label: 'Typography', types: ['fontFamily', 'fontWeight', 'textCase', 'textDecoration'] },
  { label: 'Composite', types: ['typography', 'boxShadow', 'border'] },
];

/**
 * Flat display order for Variable Manager sections.
 * Mirrors Tokens Studio's `config/tokenType.defs.json` section order.
 * The legacy `dimension` umbrella section is kept at the end so any
 * un-migrated variables still render during transition; once migration
 * is validated in the field, it can be removed.
 */
export const VARIABLE_TYPE_ORDER: VariableType[] = [
  'sizing',
  'spacing',
  'color',
  'borderRadius',
  'borderWidth',
  'border',
  'opacity',
  'boxShadow',
  'typography',
  'fontFamily',
  'fontWeight',
  'lineHeight',
  'fontSize',
  'letterSpacing',
  'paragraphSpacing',
  'paragraphIndent',
  'textCase',
  'textDecoration',
  'asset',
  'dimension',
  'boolean',
  'string',
  'number',
  'other',
];

/** Human-readable labels for variable types. */
export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = {
  color: 'Color',
  sizing: 'Sizing',
  spacing: 'Spacing',
  borderRadius: 'Border Radius',
  borderWidth: 'Border Width',
  fontSize: 'Font Size',
  lineHeight: 'Line Height',
  letterSpacing: 'Letter Spacing',
  paragraphSpacing: 'Paragraph Spacing',
  paragraphIndent: 'Paragraph Indent',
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
  asset: 'Asset',
  other: 'Other',
};
