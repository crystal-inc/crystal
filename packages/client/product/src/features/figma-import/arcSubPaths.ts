import type { PathVertex, SubPath } from '@repo/engine/nodes';
import { ellipseToSubPath } from '@repo/engine/paths';
import type { FigmaNodeChange, FigmaVector } from './parseFigFile';

type ArcData = NonNullable<FigmaNodeChange['arcData']>;

const FULL_TURN = Math.PI * 2;
const isFullTurn = ({ startingAngle, endingAngle }: ArcData) =>
  !(Math.abs(endingAngle - startingAngle) < FULL_TURN - 1e-3);

/**
 * An ellipse is an arc/donut (not a plain disc) when it has a hole or a sweep
 * narrower than a full turn. A small epsilon absorbs float noise on the
 * full-circle angles Figma stores by default.
 */
export function isArc(arc: ArcData): boolean {
  return arc.innerRadius > 1e-4 || !isFullTurn(arc);
}

/** A pie, a ring or a piece of one, in a box of this size. */
export function arcSubPaths({ x, y }: FigmaVector, arc: ArcData): SubPath[] {
  const { startingAngle: from, endingAngle: to } = arc;
  const hole = Math.min(1, Math.max(0, arc.innerRadius));
  if (isFullTurn(arc)) {
    const inside = (ratio: number) =>
      ellipseToSubPath({
        x: (x * (1 - ratio)) / 2,
        y: (y * (1 - ratio)) / 2,
        width: x * ratio,
        height: y * ratio,
      });
    return [inside(1), inside(hole)];
  }
  const bend = (radius: number, start: number, end: number): PathVertex[] => {
    const steps = Math.max(1, Math.ceil(Math.abs(end - start) / (Math.PI / 2)));
    const step = (end - start) / steps;
    const reach = (4 / 3) * Math.tan(step / 4);
    return Array.from({ length: steps + 1 }, (_, i): PathVertex => {
      const [cos, sin] = [
        Math.cos(start + step * i),
        Math.sin(start + step * i),
      ];
      const [rx, ry] = [(x / 2) * radius, (y / 2) * radius];
      const handle = (sign: 1 | -1) => ({
        x: -sin * rx * reach * sign,
        y: cos * ry * reach * sign,
      });
      return {
        x: x / 2 + cos * rx,
        y: y / 2 + sin * ry,
        handleIn: i > 0 ? handle(-1) : null,
        handleOut: i < steps ? handle(1) : null,
        vertexType: 'asymmetric',
      };
    });
  };
  const centre: PathVertex = {
    x: x / 2,
    y: y / 2,
    handleIn: null,
    handleOut: null,
    vertexType: 'straight',
  };
  return [
    {
      vertices: [
        ...bend(1, from, to),
        ...(hole > 1e-4 ? bend(hole, to, from) : [centre]),
      ],
      closed: true,
    },
  ];
}
