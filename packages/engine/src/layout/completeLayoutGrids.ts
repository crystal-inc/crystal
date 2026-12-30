import { cssToRgba, type RGBA } from '@repo/paint';
import type {
  LayoutGrid,
  LayoutGridAlignment,
  LayoutGridPattern,
} from '../nodes/types';
import { DEFAULT_LAYOUT_GRID_COLOR } from './layoutGrid';

const PATTERNS: readonly unknown[] = [
  'columns',
  'rows',
  'grid',
] satisfies LayoutGridPattern[];
const ALIGNMENTS: readonly unknown[] = [
  'min',
  'max',
  'center',
  'stretch',
] satisfies LayoutGridAlignment[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const isChannel = (value: unknown): boolean =>
  typeof value === 'number' && value >= 0 && value <= 1;

function isComplete(row: Record<string, unknown>): boolean {
  const { color } = row;
  return (
    typeof row.visible === 'boolean' &&
    ALIGNMENTS.includes(row.alignment) &&
    Number.isFinite(row.count) &&
    Number.isFinite(row.size) &&
    Number.isFinite(row.gutter) &&
    Number.isFinite(row.margin) &&
    isRecord(color) &&
    isChannel(color.r) &&
    isChannel(color.g) &&
    isChannel(color.b) &&
    isChannel(color.a)
  );
}

function completeColor(value: unknown): RGBA {
  if (typeof value === 'string') {
    const parsed = cssToRgba(value);
    if (parsed) return parsed;
  } else if (isRecord(value)) {
    const channels = [value.r, value.g, value.b, value.a ?? 1];
    if (channels.every(Number.isFinite)) {
      const [r, g, b, a] = (channels as number[]).map((channel) =>
        Math.min(1, Math.max(0, channel)),
      );
      return { r: r!, g: g!, b: b!, a: a! };
    }
  }
  return { ...DEFAULT_LAYOUT_GRID_COLOR };
}

const numberOrZero = (value: unknown): number =>
  Number.isFinite(value) ? (value as number) : 0;

/**
 * Layout grids from outside the typed model, each with every field a `LayoutGrid`
 * promises: a missing or unreadable field takes its default, a complete grid is
 * returned as it is. An entry without a known pattern has nothing to draw and is
 * left out. `visibleWhenUnset` says what a grid that never states it means.
 */
export function completeLayoutGrids(
  rows: readonly unknown[],
  { visibleWhenUnset }: { readonly visibleWhenUnset: boolean },
): LayoutGrid[] {
  return rows.flatMap((row) => {
    if (!isRecord(row) || !PATTERNS.includes(row.pattern)) return [];
    if (isComplete(row)) return [row as unknown as LayoutGrid];
    return [
      {
        ...row,
        pattern: row.pattern as LayoutGridPattern,
        visible: Boolean(row.visible ?? visibleWhenUnset),
        color: completeColor(row.color),
        count: numberOrZero(row.count),
        size: numberOrZero(row.size),
        gutter: numberOrZero(row.gutter),
        margin: numberOrZero(row.margin),
        alignment: ALIGNMENTS.includes(row.alignment)
          ? (row.alignment as LayoutGridAlignment)
          : 'stretch',
      },
    ];
  });
}
