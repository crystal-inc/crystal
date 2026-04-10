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

  const x = matrix?.m02 ?? 0;
  const y = matrix?.m12 ?? 0;
  const width = size?.x ?? 0;
  const height = size?.y ?? 0;
  const rotation = matrix
    ? Math.round(Math.atan2(matrix.m10, matrix.m00) * (180 / Math.PI) * 100) / 100
    : 0;

  return { x, y, width, height, rotation };
}
