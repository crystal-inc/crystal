// Gap and padding as they are SEEN: measured between boxes, the same way when a
// design is derived and every time it is compared.

import type { TokenValue } from './designTokens';
import type { Box } from './frame';

export interface Layout {
  dir: 'row' | 'column';
  gap: number;
  /** top, right, bottom, left */
  padding: [number, number, number, number];
}

/** The design attributes a layout is compared by. */
export const LAYOUT_ATTRS = [
  'gap',
  'padding.top',
  'padding.right',
  'padding.bottom',
  'padding.left',
] as const;
export type LayoutAttr = (typeof LAYOUT_ATTRS)[number];

export const isLayoutAttr = (attr: string): attr is LayoutAttr =>
  (LAYOUT_ATTRS as readonly string[]).includes(attr);

/** Attributes whose change lays the page out again. */
export const laysOut = (attr: string): boolean =>
  isLayoutAttr(attr) ||
  ['text', 'fontSize', 'fontWeight', 'fontFamily', 'w', 'h'].includes(attr);

export function layoutValue(layout: Layout, attr: LayoutAttr): number {
  if (attr === 'gap') return layout.gap;
  const [top, right, bottom, left] = layout.padding;
  return { top, right, bottom, left }[attr.slice(8)]!;
}

/** The row or column the children of a box stand in, or null when they stand in neither. */
export function measureLayout(
  parent: Box,
  children: readonly Box[],
): Layout | null {
  const first = children[0];
  if (!first || children.length < 2) return null;
  // each child with the one before it
  const pairs = children.slice(1).map((c, i) => [children[i]!, c] as const);
  const row = pairs.every(
    ([p, c]) => Math.abs(c.y - first.y) < 0.5 && c.x >= p.x + p.w - 0.5,
  );
  const col = pairs.every(([p, c]) => c.y >= p.y + p.h - 0.5);
  if (!row && !col) return null;
  const gaps = pairs.map(([p, c]) =>
    row ? c.x - (p.x + p.w) : c.y - (p.y + p.h),
  );
  const gap = gaps[0]!;
  if (gaps.some((g) => Math.abs(g - gap) > 0.5)) return null;
  const top = Math.min(...children.map((c) => c.y)) - parent.y;
  const left = Math.min(...children.map((c) => c.x)) - parent.x;
  const right =
    parent.x + parent.w - Math.max(...children.map((c) => c.x + c.w));
  const bottom =
    parent.y + parent.h - Math.max(...children.map((c) => c.y + c.h));
  // a column whose children are not flush with the start edge is not one we can state
  if (col && children.some((c) => Math.abs(c.x - parent.x - left) > 0.5))
    return null;
  return {
    dir: row ? 'row' : 'column',
    gap,
    padding: [top, Math.max(0, right), Math.max(0, bottom), left],
  };
}

/** What the keys of a design's `bind` say of a layout. */
const BOUND_AS: Record<LayoutAttr, string> = {
  gap: 'layout:gap',
  'padding.top': 'layout:paddingTop',
  'padding.right': 'layout:paddingRight',
  'padding.bottom': 'layout:paddingBottom',
  'padding.left': 'layout:paddingLeft',
};
export const bindKey = (attr: LayoutAttr): string => BOUND_AS[attr];

/** The layout attributes of a design's layer with one of them changed. */
export function withLayoutValue(
  attrs: Readonly<Record<string, unknown>>,
  attr: LayoutAttr,
  value: number,
): Record<string, unknown> {
  if (attr === 'gap') return { gap: value };
  const at = ['top', 'right', 'bottom', 'left'].indexOf(attr.slice(8));
  const { padding = 0 } = attrs;
  return {
    padding: [0, 1, 2, 3].map((i) =>
      i === at ? value : Array.isArray(padding) ? padding[i] : padding,
    ),
  };
}

/**
 * The gap and padding a design's layer states. A bound one is its token's
 * value; what a token that takes computing comes to is not known here, so it
 * makes no claim.
 */
export function statedLayout(
  attrs: Readonly<Record<string, unknown>>,
  tokens: ReadonlyMap<string, TokenValue>,
): Partial<Record<LayoutAttr, number>> {
  if (attrs.layout !== 'row' && attrs.layout !== 'column') return {};
  const { gap, padding } = attrs;
  const sides = Array.isArray(padding)
    ? padding
    : [padding, padding, padding, padding];
  const bind = attrs.bind as Record<string, { source?: string }> | undefined;
  const out: Partial<Record<LayoutAttr, number>> = {};
  LAYOUT_ATTRS.forEach((attr, i) => {
    const source = bind?.[bindKey(attr)]?.source;
    const token = source && tokens.get(/^\{(.+)\}$/.exec(source)?.[1] ?? '');
    const stated = attr === 'gap' ? gap : sides[i - 1];
    const value = !source
      ? Number(stated)
      : token && token.plain
        ? parseFloat(token.value)
        : NaN;
    if (Number.isFinite(value)) out[attr] = value;
  });
  return out;
}
