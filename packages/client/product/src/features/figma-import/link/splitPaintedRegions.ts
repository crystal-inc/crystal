import type { ApiNode, ApiPaint, ApiPath } from './figmaApiTypes';

/**
 * A vector whose regions have fills of their own, as a frame with a vector for each run of one
 * fill, then its stroke: a path here has one fill. Any other layer comes back as it is.
 */
export function splitPaintedRegions(node: ApiNode): ApiNode {
  const {
    fillGeometry = [],
    fillOverrideTable = {},
    strokeGeometry = [],
    ...layer
  } = node;
  const fillsOf = ({ overrideID }: ApiPath) =>
    fillOverrideTable[String(overrideID)]?.fills ?? node.fills;
  if (
    node.type !== 'VECTOR' ||
    fillGeometry.every((path) => fillsOf(path) === node.fills)
  )
    return node;

  const regions: { fills?: readonly ApiPaint[]; paths: ApiPath[] }[] = [];
  for (const path of fillGeometry) {
    const fills = fillsOf(path);
    const last = regions.at(-1);
    if (last?.fills === fills) last!.paths.push(path);
    else regions.push({ fills, paths: [path] });
  }
  const part = (more: Partial<ApiNode>): ApiNode => ({
    id: '',
    type: 'VECTOR',
    name: node.name,
    size: node.size,
    relativeTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    constraints: { horizontal: 'SCALE', vertical: 'SCALE' },
    ...more,
  });
  return {
    ...layer,
    type: 'FRAME',
    clipsContent: false,
    fills: [],
    strokes: [],
    children: [
      ...regions.map(({ fills, paths }) =>
        part({ fills, fillGeometry: paths }),
      ),
      ...(strokeGeometry.length && node.strokes?.length
        ? [
            part({
              strokes: node.strokes,
              strokeWeight: node.strokeWeight,
              strokeAlign: node.strokeAlign,
              strokeGeometry,
            }),
          ]
        : []),
    ],
  };
}
