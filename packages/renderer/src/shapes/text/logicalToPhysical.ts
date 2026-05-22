import type { WritingMode, Direction } from './types';

export interface LogicalToPhysicalOptions {
  inlineStart: number;
  blockStart: number;
  inlineSize: number;
  blockSize: number;
  writingMode: WritingMode;
  /** Container's inline-axis size; needed for future RTL / vertical-rl flips. */
  containerInlineSize: number;
  direction?: Direction;
}

export interface PhysicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Translate logical (writing-mode-relative) coords to physical x/y/w/h.
 * For horizontal-tb + ltr — the only mode implemented today — this is the
 * identity map. Future RTL/vertical work branches here.
 */
export function logicalToPhysical(opts: LogicalToPhysicalOptions): PhysicalRect {
  const { inlineStart, blockStart, inlineSize, blockSize, writingMode, direction = 'ltr' } = opts;
  if (writingMode === 'horizontal-tb' && direction === 'ltr') {
    return { x: inlineStart, y: blockStart, width: inlineSize, height: blockSize };
  }
  throw new Error(
    `logicalToPhysical: writingMode='${writingMode}' direction='${direction}' not yet implemented`,
  );
}
