import type { VariableType } from '@repo/engine/variables';

/**
 * Grouped variable types for the create / edit picker.
 *
 * Mirrors Tokens Studio's "type families" UI:
 *   - Color family: color + opacity (appearance-related atoms).
 *   - Dimension family: every length-shaped atom (sizing, spacing, border
 *     radius, border width) plus the umbrella `dimension`. Tokens Studio
 *     uses `dimension` as the W3C-canonical type and the rest are
 *     scope-tagged subtypes that map back to it on export.
 *   - Typography family: the nine text-styling atoms that compose the
 *     `typography` composite.
 *   - Composite: composed types (typography, border, boxShadow).
 *   - Other: type-less primitives (asset, boolean, number, text, other).
 *
 * Each token's behaviour is determined by its concrete type; these groups
 * are purely organisational and only influence the picker UI.
 */
export const VARIABLE_TYPE_GROUPS: { label: string; types: VariableType[] }[] = [
  { label: 'Color', types: ['color', 'opacity'] },
  { label: 'Dimension', types: ['sizing', 'spacing', 'borderRadius', 'borderWidth', 'dimension'] },
  { label: 'Typography', types: ['fontFamily', 'fontWeight', 'fontSize', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'paragraphIndent', 'textCase', 'textDecoration'] },
  { label: 'Composite', types: ['typography', 'border', 'boxShadow'] },
  { label: 'Other', types: ['asset', 'boolean', 'number', 'string', 'other'] },
];

/**
 * Flat display order for Variable Manager sections.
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
