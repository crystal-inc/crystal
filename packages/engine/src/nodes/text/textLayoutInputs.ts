/**
 * THE text formatting keys that move a text node's measured layout: run marks
 * plus paragraph / list block attributes the canonical text layout reads.
 * Everything else (fills, decorations, hyperlinks, `listSpacing`, `order`)
 * changes paint only. Shared by geometry invalidation and projection precision.
 */
export const TEXT_LAYOUT_FORMAT_KEYS: ReadonlySet<string> = new Set([
  // Run marks.
  'fontSize',
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'lineHeight',
  'letterSpacing',
  'textCase',
  // Paragraph attributes.
  'textAlign',
  'textWrapStrategy',
  'paragraphSpacing',
  'paragraphIndent',
  // List attributes (`list_item.listStyle`, `bullet_list.bulletStyle`).
  'listStyle',
  'bulletStyle',
]);

/** Whether a mark type or block attribute can change measured text layout. */
export function isTextLayoutFormat(key: string): boolean {
  return TEXT_LAYOUT_FORMAT_KEYS.has(key);
}
