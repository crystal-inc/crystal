export interface SpaceWindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A stable number in [0, 1) for a key, so a window keeps its place. */
function hash01(key: string, salt: number) {
  let value = 2166136261 ^ salt;
  for (let index = 0; index < key.length; index++) {
    value ^= key.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return ((value >>> 0) % 10000) / 10000;
}

/**
 * Windows laid out the way Mission Control lays them out: the whole area is
 * shared out into cells — rows filling the height, cells filling each row's
 * width in proportion to their window — and each window sits in its cell at
 * its own proportions and at its own `weight` of the cell (bigger content,
 * bigger window, as Mission Control keeps windows their relative size), a
 * little off its centre, so the arrangement fills the space without reading
 * as a grid. The offset comes from each window's key, so nothing moves on
 * redraw.
 */
export function layoutSpaceWindows(
  windows: readonly { key: string; aspect: number; weight?: number }[],
  area: { width: number; height: number },
  options: { gap: number; labelHeight: number },
): SpaceWindowRect[] {
  const count = windows.length;
  if (count === 0 || area.width <= 0 || area.height <= 0) return [];
  const { gap, labelHeight } = options;
  // The row count that lets the windows be tallest.
  let best: { rows: number[][]; height: number } | null = null;
  for (let rowCount = 1; rowCount <= count; rowCount++) {
    const perRow = Math.ceil(count / rowCount);
    const rows: number[][] = [];
    for (let index = 0; index < count; index += perRow)
      rows.push(
        Array.from(
          { length: Math.min(perRow, count - index) },
          (_, offset) => index + offset,
        ),
      );
    const byWidth = Math.min(
      ...rows.map(
        (row) =>
          (area.width - gap * (row.length - 1)) /
          row.reduce((sum, index) => sum + windows[index]!.aspect, 0),
      ),
    );
    const byHeight =
      (area.height - gap * (rows.length - 1)) / rows.length - labelHeight;
    const height = Math.min(byWidth, byHeight);
    if (height > 0 && (!best || height > best.height)) best = { rows, height };
  }
  if (!best) return [];
  const { rows } = best;
  const rowHeight = (area.height - gap * (rows.length - 1)) / rows.length;
  const rects: SpaceWindowRect[] = [];
  rows.forEach((row, rowIndex) => {
    const top = rowIndex * (rowHeight + gap);
    const aspectSum = row.reduce(
      (sum, index) => sum + windows[index]!.aspect,
      0,
    );
    const room = area.width - gap * (row.length - 1);
    let left = 0;
    for (const index of row) {
      const window = windows[index]!;
      const cellWidth = (room * window.aspect) / aspectSum;
      const cellHeight = rowHeight - labelHeight;
      const scale = Math.min(1, Math.max(0.5, window.weight ?? 0.9));
      const height = Math.min(cellHeight, cellWidth / window.aspect) * scale;
      const width = height * window.aspect;
      rects[index] = {
        x: left + (cellWidth - width) * hash01(window.key, 2),
        y: top + (cellHeight - height) * hash01(window.key, 3),
        width,
        height,
      };
      left += cellWidth + gap;
    }
  });
  return rects;
}
