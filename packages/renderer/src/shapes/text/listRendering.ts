const BULLET_GLYPHS = {
  dot: '•',
  dash: '\u2013',
  circle: '○',
} as const;

const INDENT_PER_LEVEL = 24; // px

interface ListPrefixContext {
  listType: 'bullet' | 'ordered' | null;
  bulletStyle?: 'dot' | 'dash' | 'circle';
  itemIndex?: number; // 0-based within parent list
  orderedStart?: number; // start number from ordered_list.attrs.order
  level: number;
}

export function listPrefixFor(
  ctx: ListPrefixContext,
): { glyph: string; indent: number } | null {
  if (ctx.listType === null) return null;
  const indent = ctx.level * INDENT_PER_LEVEL;
  if (ctx.listType === 'bullet') {
    return {
      glyph: BULLET_GLYPHS[ctx.bulletStyle ?? 'dot'],
      indent,
    };
  }
  const start = ctx.orderedStart ?? 1;
  const number = start + (ctx.itemIndex ?? 0);
  return { glyph: `${number}.`, indent };
}
