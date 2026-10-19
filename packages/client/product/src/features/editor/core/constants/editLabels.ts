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
  // Transform. Every one of these writes PER ELEMENT on a multi-selection,
  // including both flips — one label per field, because the user typed in one
  // field however many elements it reached.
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
  strokeWeightMode: field('Stroke width mode'),

  // Effect
  effect: field('Effect'),

  // Corner radius
  cornerRadius: field('Corner radius'),
  cornerRadiusMode: field('Corner radius mode'),
  cornerSmoothing: field('Corner smoothing'),

  // Radial shape (polygon / star)
  pointCount: field('Point count'),
  starRatio: field('Star ratio'),

  // Text
  fontFamily: field('Font family'),
  fontSize: field('Font size'),
  fontWeight: field('Font weight'),
  lineHeight: field('Line height'),
  textAlign: field('Text align'),
  verticalAlign: field('Vertical align'),
  autoResize: field('Auto resize'),
  maxLines: field('Max lines'),
  letterSpacing: field('Letter spacing'),
  paragraphSpacing: field('Paragraph spacing'),
  textDecoration: field('Text decoration'),
  textTransform: field('Text transform'),
  textCase: field('Text case'),
  paragraphIndent: field('Paragraph indent'),
  leadingTrim: field('Vertical trim'),
  textTruncation: field('Truncate text'),
  listStyle: field('List style'),
  color: field('Text color'),
  colorOpacity: field('Text color opacity'),

  // Image
  image: field('Image'),
  removeImage: field('Remove image'),
  imageFit: field('Image fit'),
  imageAdjust: field('Image adjustment'),
  imageTileScale: field('Image tile scale'),

  // Arrowheads
  startArrowhead: field('Start arrowhead'),
  endArrowhead: field('End arrowhead'),

  // Auto-layout
  autoLayout: field('Auto-layout'),
  padding: field('Padding'),
  layoutChildSizing: field('Layout child sizing'),
  layoutChildSizeLimit: field('Layout child size limit'),
  absolutePosition: field('Absolute position'),
} as const;

/**
 * Build a property-panel edit label from a dynamic field name.
 *
 * Resolves the field name against the canonical `EDIT_LABEL` map when the
 * field is a known entry — so a write through `editLabelFor('textAlign')`
 * produces the same user-visible undo label as a write through
 * `EDIT_LABEL.textAlign`. Falls back to `Edit selection: <raw field>` for
 * unknown fields (rare; the typed `EDIT_LABEL` map should cover the catalog).
 *
 * Prefer the `EDIT_LABEL` map directly for known fields at the call site —
 * the dynamic form is for generic dispatchers (e.g. `useAutoLayout`'s setter
 * fan-out, scene-store text writes) where the field is chosen at runtime.
 */
export function editLabelFor(field: string): `Edit selection: ${string}` {
  return (
    (EDIT_LABEL as Record<string, `Edit selection: ${string}` | undefined>)[
      field
    ] ?? `${PREFIX}: ${field}`
  );
}
