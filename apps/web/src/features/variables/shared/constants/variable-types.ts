import type { VariableType } from '@repo/engine/variables';

/**
 * Grouped variable types for the create / edit picker.
 *
 * Type families follow common design-token UI groupings:
 *   - Color family: color + opacity (appearance-related atoms).
 *   - Dimension family: every length-shaped atom (sizing, spacing, border
 *     radius, border width) plus the umbrella `dimension`. The unofficial
 *     subtypes carry a semantic over `dimension` that survives the
 *     round-trip; on DTCG import a generic `dimension` is promoted to one
 *     of these via `$extensions.scopes` tags.
 *   - Typography family: the eight text-styling atoms that compose the
 *     `typography` composite.
 *   - Composite: composed types (typography, border, boxShadow).
 *   - Other: type-less primitives (asset, boolean, number, text, other).
 *
 * Internal-only types (`paragraphIndent`) are intentionally absent — they
 * exist in the type system to round-trip imported tokens but aren't
 * exposed as a separate top-level type in the picker (they live as a
 * field of the typography composite or as a scoped `dimension`).
 */
export const VARIABLE_TYPE_GROUPS: { label: string; types: VariableType[] }[] = [
  { label: 'Color', types: ['color', 'opacity'] },
  { label: 'Dimension', types: ['sizing', 'spacing', 'borderRadius', 'borderWidth', 'dimension'] },
  { label: 'Typography', types: ['fontFamily', 'fontWeight', 'fontSize', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'textCase', 'textDecoration'] },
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
