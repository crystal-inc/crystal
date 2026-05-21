/**
 * User-facing labels for atomic edit operations on a selection.
 *
 * Every property-panel edit fans out through `doc.atomic(label, fn)` so the
 * label shows up in the undo/redo tooltip. Centralising the strings here
 * keeps wording consistent, prevents typos from drifting between hooks, and
 * makes future i18n a single-file change.
 *
 * Convention: every label starts with the `'Edit selection: '` prefix so a
 * stack of mixed edits reads coherently (`Undo Edit selection: Opacity`).
 *
 * Non-selection-edit labels (align, distribute, add/remove fill, rename
 * layers, …) live with the op that emits them — they're one-off, not part
 * of this property-panel grammar.
 */

const PREFIX = 'Edit selection';

const field = (name: string) => `${PREFIX}: ${name}` as const;

export const EDIT_LABEL = {
  // Transform (per-node uniform writes; bbox-delta math uses dedicated labels)
  x: field('X'),
  y: field('Y'),
  width: field('Width'),
  height: field('Height'),
  rotation: field('Rotation'),
  flipHorizontal: field('Flip horizontal'),
  flipVertical: field('Flip vertical'),

  // Appearance
  opacity: field('Opacity'),
  blendMode: field('Blend mode'),

  // Fill (item-level edits; add/remove use their own labels in the hook)
  fill: field('Fill'),
  fillVisibility: field('Fill visibility'),

  // Stroke
  stroke: field('Stroke'),
  strokeVisibility: field('Stroke visibility'),

  // Effect
  effect: field('Effect'),

  // Corner radius
  cornerRadius: field('Corner radius'),
  cornerRadiusMode: field('Corner radius mode'),
  cornerSmoothing: field('Corner smoothing'),

  // Text
  fontFamily: field('Font family'),
  fontSize: field('Font size'),
  fontWeight: field('Font weight'),
  lineHeight: field('Line height'),
  textAlign: field('Text align'),
  verticalAlign: field('Vertical align'),
  autoResize: field('Auto resize'),
  letterSpacing: field('Letter spacing'),
  paragraphSpacing: field('Paragraph spacing'),
  textDecoration: field('Text decoration'),
  textTransform: field('Text transform'),
  textCase: field('Text case'),
  paragraphIndent: field('Paragraph indent'),
  color: field('Text color'),

  // Image
  image: field('Image'),
  removeImage: field('Remove image'),

  // Arrowheads
  startArrowhead: field('Start arrowhead'),
  endArrowhead: field('End arrowhead'),

  // Auto-layout
  autoLayout: field('Auto-layout'),
  padding: field('Padding'),
  layoutChildSizing: field('Layout child sizing'),
  absolutePosition: field('Absolute position'),
} as const;

/**
 * Build a property-panel edit label from a dynamic field name. Use for
 * generic `writeLayout(key, value)`-style hooks where the field is a typed
 * key chosen by the caller (e.g. `useAutoLayout`'s setter dispatcher).
 *
 * Prefer the `EDIT_LABEL` map for known fields — the dynamic form bypasses
 * the typo guard the map provides.
 */
export function editLabelFor(field: string): `Edit selection: ${string}` {
  return `${PREFIX}: ${field}`;
}
