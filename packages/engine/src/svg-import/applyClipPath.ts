import type { INode } from 'svgson';
import { booleanIntersect } from '../paths/boolean';
import type { PathComponent, SubPath } from '../nodes/types';
import { convertPathD } from './convertPath';
import { shapeToD } from './shapeToD';

/**
 * Bake an SVG <clipPath> destructively: the clipped path becomes the boolean
 * intersection of itself with the union of the clipPath's shapes.
 *
 * Lossy when the original path has open subpaths or self-intersecting fills.
 *
 * Note: `booleanIntersect` reduces a flat SubPath[] by pairwise intersection.
 * We pass [...source.subPaths, ...clipSubPaths] so each source sub-path is
 * intersected against the collected clip geometry.
 */
export function applyClipPath(
  source: PathComponent,
  clipPathNode: INode,
  accumulatedTransform: string,
): PathComponent {
  const clipSubPaths: SubPath[] = [];
  for (const child of clipPathNode.children ?? []) {
    let d: string | null = null;
    if (child.name === 'path') d = child.attributes.d ?? null;
    else d = shapeToD(child.name, child.attributes);
    if (!d) continue;
    const clipComp = convertPathD(d, accumulatedTransform);
    clipSubPaths.push(...clipComp.subPaths);
  }
  if (clipSubPaths.length === 0) return source;

  const result = booleanIntersect([...source.subPaths, ...clipSubPaths]);
  return { subPaths: result, fillRule: source.fillRule };
}
