import type { FigmaMatrix as Matrix, FigmaVector as Vector } from './parseFigFile';

export interface TransformResult {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export function convertTransform(
  matrix: Matrix | undefined,
  size: Vector | undefined,
): TransformResult {
  if (!matrix && !size) {
    return { x: 0, y: 0, width: 0, height: 0, rotation: 0 };
  }

  const width = size?.x ?? 0;
  const height = size?.y ?? 0;
  const rotation = matrix
    ? Math.round(Math.atan2(matrix.m10, matrix.m00) * (180 / Math.PI) * 100) / 100
    : 0;

  // Figma's matrix maps the node's LOCAL origin (top-left corner) to (m02, m12).
  // The engine instead positions the node by its CENTER ((x+w/2, y+h/2)) and
  // rotates around that center (see renderer applyTransform). For an unrotated
  // node the two agree (x = m02), but under rotation the mapped origin is no
  // longer the visual top-left — so derive x/y from where the LOCAL CENTER maps,
  // then back out the half-extent. This keeps rotated instances (e.g. an arrow
  // flipped 180° to point the other way) both correctly placed AND oriented.
  let x = matrix?.m02 ?? 0;
  let y = matrix?.m12 ?? 0;
  if (matrix) {
    const cx = matrix.m00 * (width / 2) + matrix.m01 * (height / 2) + matrix.m02;
    const cy = matrix.m10 * (width / 2) + matrix.m11 * (height / 2) + matrix.m12;
    x = cx - width / 2;
    y = cy - height / 2;
  }

  return { x, y, width, height, rotation };
}
